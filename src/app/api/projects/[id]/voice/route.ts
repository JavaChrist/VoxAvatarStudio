import { hasActiveRenderList } from "@/features/projects/render";
import { hasActiveProjectAvatar } from "@/features/projects/video";
import { isVoiceReady } from "@/server/character-voices";
import { errorCode } from "@/server/firebase-admin";
import { getProject, saveVoice } from "@/server/projects";
import { isRenderBusy, isScriptBusy, isVideoBusy, withVoiceLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";
import { VOICE_ERROR_STATUS, VoiceGenerationError, generateVoice, voiceUrl } from "@/server/voice";
import { runStudioPaid, SpendBusyError, spendErrorResponse } from "@/server/spend";
import { estimateVoiceCostUsd, voiceBilledCharacters, voiceCharacter } from "@/features/projects/voice";
import { appearanceCharacter } from "@/features/projects/appearance";
import { hasPartnerLines } from "@/features/projects/script";
import { usdToMicros } from "@/features/budget/money";

// Une scène par appel : la synthèse d'une minute de voix prend en général moins d'une minute en tout,
// et chaque appel à ElevenLabs est borné à 90 s.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

/** Génère (ou régénère) la voix du script avec ElevenLabs : un appel facturé. Renvoie le projet et un lien d'écoute. */
export async function POST(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  let project;
  try {
    project = await getProject(user.uid, id);
  } catch (error) {
    console.error("[voice] project read failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  // Chaque personnage a sa voix : sans la sienne, on refuse plutôt que d'en prendre une autre.
  if (!(await isVoiceReady(voiceCharacter(project.appearance)))) return Response.json({ error: "not_configured" }, { status: 503 });
  if (!project.script) return Response.json({ error: "script_missing" }, { status: 409 });
  // Duo : le second personnage lit ses propres répliques, il lui faut sa voix.
  if (project.partner && hasPartnerLines(project.script.scenes) && !(await isVoiceReady(appearanceCharacter(project.partner)))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  // Le script ne doit pas changer pendant la synthèse.
  if (isScriptBusy(id)) return Response.json({ error: "in_progress" }, { status: 409 });
  // fal lit le MP3 au démarrage de la vidéo : on ne le remplace pas tant qu'une vidéo est en cours.
  if (isVideoBusy(id) || hasActiveProjectAvatar(project)) return Response.json({ error: "video_in_progress" }, { status: 409 });
  // Le rendu télécharge aussi le MP3 et son alignement.
  if (isRenderBusy(id) || hasActiveRenderList(project.renderLibrary)) {
    return Response.json({ error: "render_in_progress" }, { status: 409 });
  }

  // Réserver ce qui sera facturé : une scène dite à deux voix compte deux fois, comme à la régularisation.
  const characters = voiceBilledCharacters(project.script, project.partner);
  const estimateMicros = usdToMicros(estimateVoiceCostUsd(characters));
  if (estimateMicros == null || estimateMicros <= 0) {
    return Response.json({ error: "invalid_amount" }, { status: 400 });
  }

  try {
    const paid = await runStudioPaid({
      uid: user.uid,
      projectId: id,
      operation: "generate_voice",
      estimateMicros,
      actor: { type: "session", id: user.uid },
      submit: async ({ markSubmitted }) => {
        const locked = await withVoiceLock(id, async () => saveVoice(id, await generateVoice(project, { onBilledAttempt: markSubmitted })));
        if (!locked) throw new SpendBusyError();
        return locked.value;
      },
      actualMicros: (saved) => usdToMicros(estimateVoiceCostUsd(saved.voice?.characters ?? characters)) ?? estimateMicros,
    });
    if (!paid.ok) {
      const mapped = spendErrorResponse(paid.error);
      return Response.json({ error: paid.error }, { status: mapped.status });
    }
    const saved = paid.result;
    return Response.json({ project: saved, audio: saved.voice ? await voiceUrl(saved.voice) : null, holdId: paid.holdId });
  } catch (error) {
    if (error instanceof SpendBusyError) return Response.json({ error: "in_progress" }, { status: 409 });
    if (error instanceof VoiceGenerationError) {
      console.error("[voice] generation failed", error.code, error.message);
      return Response.json({ error: error.code }, { status: VOICE_ERROR_STATUS[error.code] });
    }
    console.error("[voice] save failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/** Renvoie un nouveau lien d'écoute temporaire pour la voix existante (gratuit : aucun appel à ElevenLabs). */
export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  try {
    const project = await getProject(user.uid, id);
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    if (!project.voice) return Response.json({ error: "no_voice" }, { status: 404 });
    return Response.json(await voiceUrl(project.voice), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[voice] url failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
