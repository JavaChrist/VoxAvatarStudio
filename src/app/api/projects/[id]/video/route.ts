import { VIDEO_FORMATS, type Project, type VideoFormat } from "@/features/projects/schema";
import { avatarKey, videoPlaybackKey, type AvatarVideos } from "@/features/projects/video";
import { isVoiceStale } from "@/features/projects/voice";
import { isSpeaker, isUnison, type Speaker } from "@/features/projects/script";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { readAnimationPrompt } from "@/features/projects/animation";
import { getProject, saveAnimationPrompt, saveAvatar, updateAvatar } from "@/server/projects";
import { isVoiceBusy, withVideoLock, withVideoPollLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";
import { estimateAvatarCostUsd } from "@/features/projects/pricing";
import { usdToMicros } from "@/features/budget/money";
import { runStudioPaid, settleAvatarSpend, SpendBusyError, spendErrorResponse } from "@/server/spend";
import { AVATAR_ERROR_STATUS, AvatarGenerationError, avatarUrl, refreshAvatar, startAvatar } from "@/server/video";

// Le suivi peut copier une vidéo de 90 s (environ 90 Mo) de fal vers Storage ; le lancement est quasi immédiat.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };
type PlaybackUrls = Partial<Record<string, { url: string; expiresAt: string }>>;

const NO_STORE = { "Cache-Control": "private, no-store" };

const isFormat = (value: unknown): value is VideoFormat => typeof value === "string" && (VIDEO_FORMATS as readonly string[]).includes(value);

async function loadProject(uid: string, id: string, scope: string): Promise<Project | null | Response> {
  try {
    return await getProject(uid, id);
  } catch (error) {
    console.error(`[video] ${scope} project read failed`, errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/** Liens de lecture temporaires des clips terminés (gratuit), rangés sous la clé du clip. */
async function playbackUrls(topic: string, ...maps: AvatarVideos[]): Promise<PlaybackUrls> {
  const urls: PlaybackUrls = {};
  for (const avatars of maps) {
    for (const video of Object.values(avatars)) {
      const link = await avatarUrl(video, topic);
      if (link) urls[videoPlaybackKey(video)] = link;
    }
  }
  return urls;
}

/** Numéro de réplique reçu du navigateur : un entier à partir de 0, ou rien pour un clip qui couvre toute la voix. */
function readScene(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null) return null;
  return Number.isInteger(value) && (value as number) >= 0 ? (value as number) : "invalid";
}

/**
 * Locuteur reçu du navigateur : obligatoire sur une réplique dite à deux voix, inutile ailleurs.
 */
function readSpeaker(value: unknown): Speaker | null | "invalid" {
  if (value === undefined || value === null) return null;
  return isSpeaker(value) ? value : "invalid";
}

/**
 * Lance un clip chez fal : un appel facturé. Corps : { format: "9:16" | "4:5" | "1:1", scene?: 0, speaker?: "main" | "partner",
 * animationPrompt?: "" }. Avec scene, le clip ne couvre que cette réplique, avec la voix de son locuteur : jamais de
 * silence envoyé à Kling. Une réplique dite par les deux personnages a un clip par locuteur, facturé à part.
 */
export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("FAL_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;

  const body = (await request.json().catch(() => null)) as
    | { format?: unknown; scene?: unknown; speaker?: unknown; animationPrompt?: unknown }
    | null;
  if (!isFormat(body?.format)) return Response.json({ error: "format_invalid" }, { status: 422 });
  const format = body.format;
  const scene = readScene(body.scene);
  if (scene === "invalid") return Response.json({ error: "scene_invalid" }, { status: 422 });
  const speaker = readSpeaker(body.speaker);
  if (speaker === "invalid") return Response.json({ error: "speaker_invalid" }, { status: 422 });
  const animationPrompt = body.animationPrompt === undefined ? null : readAnimationPrompt(body.animationPrompt);
  if (animationPrompt === null && body.animationPrompt !== undefined) return Response.json({ error: "prompt_invalid" }, { status: 422 });

  let project = await loadProject(user.uid, id, "start");
  if (project instanceof Response) return project;
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  if (animationPrompt !== null) {
    try {
      project = await saveAnimationPrompt(id, animationPrompt);
    } catch (error) {
      console.error("[video] animation prompt failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
  }
  if (!project.voice) return Response.json({ error: "voice_missing" }, { status: 409 });
  // Pas de vidéo payante sur une voix qui ne correspond plus au script ou au personnage.
  if (isVoiceStale(project.voice, project.script, project.appearance, project.partner)) return Response.json({ error: "voice_stale" }, { status: 409 });
  if (isVoiceBusy(id)) return Response.json({ error: "in_progress" }, { status: 409 });

  // Un clip de réplique n'est facturé que sur sa propre durée.
  const timing = scene == null ? null : project.voice.scenes?.[scene];
  if (scene != null && !timing?.storagePath) return Response.json({ error: "scene_voice_missing" }, { status: 409 });
  // Réplique dite à deux voix : deux clips, donc deux dépenses distinctes sur la même réplique.
  const line = scene == null ? null : project.script?.scenes[scene];
  const unison = line ? isUnison(line) : false;
  if (unison && !speaker) return Response.json({ error: "speaker_invalid" }, { status: 422 });
  const seconds = timing ? timing.end - timing.start : project.voice.durationSeconds;
  const estimateMicros = usdToMicros(estimateAvatarCostUsd(seconds));
  if (estimateMicros == null || estimateMicros <= 0) {
    return Response.json({ error: "invalid_amount" }, { status: 400 });
  }

  try {
    const paid = await runStudioPaid({
      uid: user.uid,
      projectId: id,
      operation: `generate_avatar_video:${avatarKey(format, scene)}${unison ? `:${speaker}` : ""}`,
      estimateMicros,
      actor: { type: "session", id: user.uid },
      settleMode: "deferred",
      submit: async ({ markSubmitted, holdId }) => {
        const locked = await withVideoLock(id, async () => {
          const video = await startAvatar(project, format, scene, speaker, { onBilledAttempt: markSubmitted });
          return saveAvatar(id, { ...video, holdId });
        });
        if (!locked) throw new SpendBusyError();
        return locked.value;
      },
      actualMicros: () => null,
    });
    if (!paid.ok) {
      const mapped = spendErrorResponse(paid.error);
      return Response.json({ error: paid.error }, { status: mapped.status });
    }
    return Response.json({ project: paid.result, holdId: paid.holdId }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof SpendBusyError) return Response.json({ error: "in_progress" }, { status: 409 });
    if (error instanceof AvatarGenerationError) {
      console.error("[video] start failed", error.code, error.message);
      return Response.json({ error: error.code }, { status: AVATAR_ERROR_STATUS[error.code] });
    }
    console.error("[video] save failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * Suivi (gratuit) : met à jour les clips en cours auprès de fal, copie les vidéos terminées dans Storage, puis renvoie
 * l'état de chaque clip des deux personnages et un lien de lecture temporaire pour ceux qui sont prêts.
 */
export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  const found = await loadProject(user.uid, id, "poll");
  if (found instanceof Response) return found;
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  let project = found;

  try {
    if (hasEnv("FAL_KEY")) {
      // Si un autre suivi tourne déjà sur ce projet, on renvoie simplement l'état enregistré.
      await withVideoPollLock(id, async () => {
        let changed = false;
        for (const video of [...Object.values(project.avatars), ...Object.values(project.partnerAvatars)]) {
          const updated = await refreshAvatar(id, video);
          if (!updated) continue;
          // Seul l'état vraiment enregistré se paie : null veut dire que le webhook de fal a été plus rapide.
          const saved = await updateAvatar(id, updated);
          if (saved) await settleAvatarSpend(id, saved);
          changed = true;
        }
        // Relu : le webhook de fal a pu écrire pendant ce suivi.
        if (changed) project = (await getProject(user.uid, id)) ?? project;
      });
    }
    return Response.json(
      {
        status: project.status,
        avatars: project.avatars,
        partnerAvatars: project.partnerAvatars,
        urls: await playbackUrls(project.topic, project.avatars, project.partnerAvatars),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("[video] poll failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
