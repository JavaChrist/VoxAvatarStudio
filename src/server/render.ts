import "server-only";
import { randomBytes } from "node:crypto";
import {
  isRenderPending,
  isRenderStalled,
  montageLayers,
  renderContentType,
  renderArchivePath,
  renderOutputPath,
  SOLID_BACKDROP_DEFAULT,
  solidHex,
  type BackdropMode,
  type ProjectRender,
} from "@/features/projects/render";
import type { Project, VideoFormat } from "@/features/projects/schema";
import {
  COMPOSITION_SIZE,
  isCompositionFormat,
  sourceFormat,
  timelineShowsCaptions,
  toTimelineV2,
  usesClassicShort,
  type CompositionFormat,
} from "@/features/projects/timeline";
import {
  jobItemFromTimeline,
  montageDurationSeconds,
  montageExportIssue,
  needsAvatarChroma,
  voiceAlignmentPath,
  extensionOf,
  MONTAGE_JOB_VERSION,
  type MontageJobItem,
} from "@/features/projects/export-job";
import { usesLegacySoundtrack } from "@/features/montage/playback";
import { getBackground } from "./backgrounds";
import { getMusic } from "./music";
import { getSignature } from "./signatures";
import type { Shot } from "@/features/projects/script";
import { applyOverride, isEmptyOverride } from "@/features/projects/signature-override";
import { INSERT_EXTENSIONS } from "@/features/projects/inserts";
import { avatarAppearance, duoClips, duoCompletedAt, isAvatarStale, isDuoStale, type DuoClip } from "@/features/projects/video";
import { canPlaceDuo, commonScale, DEFAULT_APPEARANCE, outfitPose, type Appearance } from "@/features/projects/appearance";
import { hasPartnerLines, sceneSpeaker, type Speaker } from "@/features/projects/script";
import { isVoiceStale, type Voice } from "@/features/projects/voice";
import type { Background } from "@/features/backgrounds/schema";
import { MUSIC_EXTENSIONS, type Music } from "@/features/music/schema";
import type { Signature } from "@/features/signatures/schema";
import { requireEnv } from "./env";
import { contentDisposition, videoFileName } from "./file-name";
import { adminBucket } from "./firebase-admin";
import { signedReadUrl } from "./video";

// Rendu final sur GitHub Actions (.github/workflows/render.yml, script remotion/scripts/render-job.mjs).
// Doc vérifiée le 2026-11-23 : docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
// docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run et #list-workflow-runs-for-a-workflow
//
// Le dépôt est public : seul l'identifiant aléatoire du rendu part vers GitHub. Le détail du travail
// (projet, format, titre, durée, pose et cadrage de Chris, signature de fin, fond, musique, images insérées, plans des scènes) est écrit
// dans le fichier privé render-jobs/{renderId}.json du bucket.

const REPOSITORY = "JavaChrist/VoxAvatarStudio";
const WORKFLOW_FILE = "render.yml";
const WORKFLOW_REF = "main";
const GITHUB_API = "https://api.github.com";

/** Limite du titre dans le fichier de travail (contrôlée aussi par render-job.mjs). */
const TITLE_MAX = 200;
/** Limite de durée acceptée par render-job.mjs. */
const MAX_SECONDS = 120;

/** Durée de validité d'un lien de lecture ou de téléchargement dans l'app. */
export const RENDER_URL_TTL_SECONDS = 15 * 60;

/** Erreur métier : `code` est renvoyé au navigateur, jamais le détail du fournisseur. */
export class RenderError extends Error {
  constructor(
    readonly code:
      | "format_invalid"
      | "avatar_missing"
      | "avatar_stale"
      | "voice_stale"
      | "too_long"
      | "already_running"
      | "provider_error"
      | "montage_blocked"
      | "timeline_invalid"
      | "empty_timeline"
      | "asset_missing"
      | "duo_placement",
    detail: string,
  ) {
    super(detail);
  }
}

/** Statut HTTP renvoyé pour chaque erreur métier. */
export const RENDER_ERROR_STATUS: Record<RenderError["code"], number> = {
  format_invalid: 422,
  avatar_missing: 409,
  avatar_stale: 409,
  voice_stale: 409,
  too_long: 422,
  already_running: 409,
  montage_blocked: 422,
  timeline_invalid: 422,
  empty_timeline: 422,
  asset_missing: 422,
  duo_placement: 422,
  provider_error: 502,
};

const jobPath = (renderId: string) => `render-jobs/${renderId}.json`;
/** Copie du logo pour ce rendu : la signature peut changer ou être supprimée pendant que le workflow tourne. */
const jobLogoPath = (renderId: string, storagePath: string) =>
  `render-jobs/${renderId}.logo.${storagePath.split(".").pop() ?? "png"}`;

/** Instantané de la signature écrit dans le fichier de travail (lu par render-job.mjs). */
type JobSignature = {
  displayName: string;
  tagline: string;
  website: string;
  handle: string;
  qrUrl: string;
  /** Copie privée du logo dans render-jobs/, ou null. */
  logoPath: string | null;
  logoType: string | null;
};

/** Copie la signature et son logo pour ce rendu ; les fichiers render-jobs/{renderId}.* sont supprimés à la fin. */
async function snapshotSignature(renderId: string, signature: Signature): Promise<JobSignature> {
  let logoPath: string | null = null;
  if (signature.logo) {
    logoPath = jobLogoPath(renderId, signature.logo.storagePath);
    await adminBucket().file(signature.logo.storagePath).copy(adminBucket().file(logoPath));
  }
  return {
    displayName: signature.displayName,
    tagline: signature.tagline,
    website: signature.website,
    handle: signature.handle,
    qrUrl: signature.qrUrl,
    logoPath,
    logoType: signature.logo?.contentType ?? null,
  };
}
/** Copie du fond pour ce rendu : il peut être supprimé pendant que le workflow tourne. */
async function snapshotBackground(renderId: string, background: Background): Promise<{ path: string; type: string }> {
  const path = `render-jobs/${renderId}.background.${background.image.storagePath.split(".").pop() ?? "png"}`;
  await adminBucket().file(background.image.storagePath).copy(adminBucket().file(path));
  return { path, type: background.image.contentType };
}

/** Musique choisie pour un rendu, avec son volume sous la voix en pourcentage. */
export type RenderMusic = { music: Music; volume: number };

/** Copie de la musique pour ce rendu : elle peut être supprimée pendant que le workflow tourne. */
async function snapshotMusic(renderId: string, { music, volume }: RenderMusic): Promise<{ path: string; type: string; volume: number }> {
  const path = `render-jobs/${renderId}.music.${MUSIC_EXTENSIONS[music.track.contentType]}`;
  await adminBucket().file(music.track.storagePath).copy(adminBucket().file(path));
  return { path, type: music.track.contentType, volume };
}

/** Image insérée copiée pour un rendu, avec le minutage de sa scène dans la voix (secondes). */
type RenderInsert = { scene: number; path: string; type: string; start: number; end: number };

/**
 * Copie les images des scènes pour ce rendu : elles peuvent être remplacées pendant que le workflow tourne.
 * Le minutage vient de la voix (déjà vérifiée à jour) ; les images posées sur une scène disparue sont ignorées.
 */
async function snapshotInserts(renderId: string, project: Project, voice: Voice): Promise<RenderInsert[]> {
  const sceneCount = Math.min(project.script?.scenes.length ?? 0, voice.scenes.length);
  const entries = Object.entries(project.inserts)
    .map(([key, insert]) => ({ scene: Number(key), insert }))
    .filter(({ scene }) => Number.isInteger(scene) && scene >= 0 && scene < sceneCount)
    .sort((a, b) => a.scene - b.scene);
  return Promise.all(
    entries.map(async ({ scene, insert }) => {
      const path = `render-jobs/${renderId}.insert-${scene}.${INSERT_EXTENSIONS[insert.contentType]}`;
      await adminBucket().file(insert.storagePath).copy(adminBucket().file(path));
      // L'index est borné par sceneCount, donc le minutage existe.
      const { start, end } = voice.scenes[scene]!;
      return { scene, path, type: insert.contentType, start, end };
    }),
  );
}

/**
 * Plan choisi pour une scène, avec les secondes pendant lesquelles il tient l'écran.
 * En duo, le plan porte son locuteur : le gros plan vise celui qui parle.
 */
type RenderShot = { scene: number; shot: Shot; start: number; end: number; speaker?: Speaker };

/**
 * Plans des scènes qui en ont un. Un plan tient du début de sa scène au début de la suivante (la première dès 0, la
 * dernière jusqu'à la fin de la voix) : le cadrage ne change pas pendant le silence entre deux scènes.
 */
function renderShots(project: Project, voice: Voice, duo: boolean): RenderShot[] {
  const scenes = (project.script?.scenes ?? []).slice(0, voice.scenes.length);
  return scenes.flatMap((item, scene) => {
    const { shot } = item;
    if (!shot) return [];
    const start = scene === 0 ? 0 : voice.scenes[scene]!.start;
    const end = scene === scenes.length - 1 ? voice.durationSeconds : voice.scenes[scene + 1]!.start;
    if (!(end > start)) return [];
    if (!duo) return [{ scene, shot, start, end }];
    const speaker = sceneSpeaker(item);
    // Réplique dite à deux voix : les deux bouches bougent, un gros plan sur l'une d'elles ne veut rien dire.
    if (speaker === "both") return shot === "chris_close" ? [] : [{ scene, shot, start, end }];
    return [{ scene, shot, start, end, speaker }];
  });
}

/**
 * Secondes voix à poser en parallèle de voice.mp3 : une réplique dite à deux voix a un MP3 de plus,
 * joué au début de sa scène. La voix principale, elle, est déjà recollée dans voice.mp3.
 */
const unisonVoices = (voice: Voice) =>
  voice.scenes.flatMap((timing, scene) =>
    timing.unisonStoragePath ? [{ scene, path: timing.unisonStoragePath, start: timing.start }] : [],
  );

const resultPath = (renderId: string) => `render-jobs/${renderId}.result.json`;

function githubHeaders(): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${requireEnv("GITHUB_RENDER_TOKEN")}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/** Lance le workflow ; renvoie l'identifiant de l'exécution si l'API le fournit (réponse 200), sinon null (204). */
async function dispatchWorkflow(renderId: string): Promise<number | null> {
  const response = await fetch(`${GITHUB_API}/repos/${REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    headers: { ...githubHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ ref: WORKFLOW_REF, inputs: { render_id: renderId } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 204) return null;
  if (!response.ok) {
    await response.body?.cancel();
    throw new RenderError("provider_error", `github dispatch ${response.status}`);
  }
  const data = (await response.json().catch(() => null)) as { workflow_run_id?: unknown } | null;
  return typeof data?.workflow_run_id === "number" ? data.workflow_run_id : null;
}

/**
 * Lance le rendu d'un format sur GitHub Actions (gratuit pour un dépôt public).
 * Le propriétaire du projet, de la signature, du fond et de la musique doit avoir été vérifié (getProject, getSignature, getBackground, getMusic) ;
 * l'appelant enregistre le résultat avec saveRender. Les réglages de signature du projet (accroche, QR code, logo)
 * sont posés sur la signature choisie ; sans signature choisie, ils sont ignorés.
 */
/**
 * Bloc `duo` du travail : un calque par locuteur, le principal d'abord.
 * L'echelle vient de commonScale (même taille à l'écran), la boîte de corps est donnée en fractions
 * de l'image, car remotion/src ne peut pas lire le catalogue des tenues.
 */
function duoJob(main: Appearance, partner: Appearance, format: VideoFormat, clips: readonly DuoClip[]) {
  const scales = commonScale([main, partner], format);
  const size = COMPOSITION_SIZE[format];
  if (!scales) throw new RenderError("duo_placement", "duo non plaçable dans ce cadrage");
  return [main, partner].map((appearance, index) => {
    const box = outfitPose(appearance)?.bodyBoxes?.[format];
    if (!box) throw new RenderError("duo_placement", "boîte de corps absente");
    const speaker = index === 0 ? "main" : "partner";
    return {
      speaker,
      scale: scales[index]!.scale,
      body: {
        x: box.x / size.width,
        y: box.y / size.height,
        width: box.width / size.width,
        height: box.height / size.height,
      },
      clips: clips
        .filter((clip) => clip.speaker === speaker)
        // Sur une réplique dite à deux voix, le clip du second personnage porte le suffixe -duo.
        .map(({ scene, start, end, video }) => ({ scene, start, end, ...(video.unison === true ? { unison: true } : {}) })),
    };
  });
}

export async function startRender(
  project: Project,
  format: CompositionFormat,
  signature: Signature | null,
  background: Background | null,
  music: RenderMusic | null = null,
  backdrop: { mode: BackdropMode; color?: string } = { mode: "decor" },
): Promise<ProjectRender> {
  if (!usesClassicShort(project)) throw new RenderError("montage_blocked", "Short n'est pas lancé pour un projet montage");
  // Les clips Kling gardent leur format : en 16:9 ce sont ceux du 9:16, seul le cadre de la composition s'elargit.
  const source = sourceFormat(format);
  if (!project.formats.includes(source)) throw new RenderError("format_invalid", `format ${format} non choisi`);
  const voice = project.voice;
  const scenes = project.script?.scenes ?? [];
  // Duo : un second personnage, et au moins une réplique pour lui. Chaque locuteur a son clip par réplique.
  const partner = hasPartnerLines(scenes) ? project.partner : null;
  const main = project.appearance ?? DEFAULT_APPEARANCE;
  // Cadre large : il n'existe que pour le duo, personne n'a d'image de reference en 16:9.
  if (format === "16:9" && !partner) throw new RenderError("format_invalid", "cadre large reserve au duo");
  const avatar = partner ? undefined : project.avatars[source];
  const clips = partner && voice
    ? duoClips(project.avatars, project.partnerAvatars, source, scenes.map(sceneSpeaker), voice)
    : null;
  if (!voice || (partner ? !clips : !avatar || avatar.state !== "done" || !avatar.completedAt)) {
    throw new RenderError("avatar_missing", "vidéo du personnage absente");
  }
  if (isVoiceStale(voice, project.script, project.appearance, project.partner)) throw new RenderError("voice_stale", "voix périmée");
  if (partner && clips) {
    if (isDuoStale(clips, voice, project.appearance, partner, project.animationPrompt)) {
      throw new RenderError("avatar_stale", "clip d'une réplique périmé");
    }
    // Sans boîte de corps pour les deux (poses assise et bureau), la hauteur commune ne se calcule pas.
    if (!canPlaceDuo(main, partner, source)) throw new RenderError("duo_placement", "duo non plaçable dans ce cadrage");
  } else if (avatar && isAvatarStale(avatar, voice, project.appearance, project.animationPrompt)) {
    throw new RenderError("avatar_stale", "vidéo du personnage périmée");
  }
  if (!(voice.durationSeconds > 0 && voice.durationSeconds <= MAX_SECONDS)) throw new RenderError("too_long", "durée hors limite");
  const transparent = backdrop.mode === "transparent";
  const current = project.renderLibrary.find((item) => item.format === format && isRenderPending(item) && !isRenderStalled(item));
  if (current) {
    throw new RenderError("already_running", "rendu déjà en cours");
  }

  // 128 bits aléatoires en base64url (22 caractères) : imprévisible, et accepté par le motif du workflow.
  const renderId = randomBytes(16).toString("base64url");
  const title = (project.script?.title ?? project.topic).trim().slice(0, TITLE_MAX);
  const color = backdrop.mode === "solid" ? solidHex(backdrop.color ?? SOLID_BACKDROP_DEFAULT) ?? SOLID_BACKDROP_DEFAULT : null;
  const customized = !transparent && signature !== null && !isEmptyOverride(project.signatureOverride);
  const mounted = !transparent && signature ? applyOverride(signature, project.signatureOverride) : null;
  const image = backdrop.mode === "decor" ? background : null;
  const layers = montageLayers({ showTitle: project.showTitle, showCaptions: project.showCaptions, backdrop: backdrop.mode });
  const duo = partner && clips ? duoJob(main, partner, source, clips) : null;
  // Largeur d'une image de clip quand sa hauteur vaut 1, rapportee a celle de la composition : 1 quand les deux
  // formats coincident, 0,316 pour un clip 9:16 pose dans un cadre 16:9. Le gros plan reste le meme, les deux tiennent.
  const clipSize = COMPOSITION_SIZE[source];
  const frameSize = COMPOSITION_SIZE[format];
  const duoWidthRatio = (clipSize.width / clipSize.height) / (frameSize.width / frameSize.height);
  try {
    const job = {
      version: 1,
      projectId: project.id,
      format,
      source,
      duoWidthRatio,
      title,
      durationSeconds: voice.durationSeconds,
      // Pose de la vidéo de Chris utilisée : elle règle le cadrage du montage (Short.tsx).
      pose: avatar ? avatarAppearance(avatar).pose : "standing",
      // Chris en pied ou non sur cette vidéo : le gros plan agrandit davantage un plan en pied.
      // Le WebM transparent ne passe pas par ce cadrage : le plan détouré est exporté tel quel.
      framing: transparent || !avatar ? null : avatar.framing ?? null,
      backdrop: transparent ? "transparent" : color ? "solid" : image ? "image" : "gradient",
      solidColor: color,
      showTitle: layers.showTitle,
      showCaptions: layers.showCaptions,
      signature: mounted ? await snapshotSignature(renderId, mounted) : null,
      background: image ? await snapshotBackground(renderId, image) : null,
      music: !transparent && music ? await snapshotMusic(renderId, music) : null,
      inserts: transparent ? [] : await snapshotInserts(renderId, project, voice),
      // Le duo transparent passe par le montage Remotion : ses gros plans survivent. Le solo est exporté tel quel.
      shots: transparent && !duo ? [] : renderShots(project, voice, duo !== null),
      duo,
      voices: duo ? unisonVoices(voice) : [],
      outputPath: renderArchivePath(project.id, renderId, backdrop.mode),
    };
    await adminBucket()
      .file(jobPath(renderId))
      .save(JSON.stringify(job), { contentType: "application/json", resumable: false });
  } catch (error) {
    // Erreur Storage : remontée telle quelle (erreur serveur), sans laisser de fichier orphelin.
    await cleanupJob(renderId);
    throw error;
  }

  let runId: number | null;
  try {
    runId = await dispatchWorkflow(renderId);
  } catch (error) {
    await cleanupJob(renderId);
    if (error instanceof RenderError) throw error;
    throw new RenderError("provider_error", "github dispatch réseau");
  }

  console.info("[render] dispatched", { format, renderId, runId });
  return {
    format,
    state: "queued",
    renderId,
    runId,
    avatarCompletedAt: clips ? duoCompletedAt(clips) : avatar?.completedAt ?? "",
    submittedAt: new Date().toISOString(),
    completedAt: null,
    storagePath: renderArchivePath(project.id, renderId, backdrop.mode),
    durationSeconds: voice.durationSeconds,
    sizeBytes: null,
    renderSeconds: null,
    error: null,
    signatureId: mounted ? signature?.id ?? null : null,
    signatureName: mounted ? signature?.name ?? null : null,
    signatureCustomized: customized,
    backgroundId: image?.id ?? null,
    backgroundName: transparent ? "Transparent" : color ? `Couleur ${color}` : image?.name ?? null,
    backdrop: backdrop.mode,
    solidColor: color,
    showTitle: layers.showTitle,
    showCaptions: layers.showCaptions,
    musicId: !transparent ? music?.music.id ?? null : null,
    musicName: !transparent ? music?.music.name ?? null : null,
    musicVolume: !transparent ? music?.volume ?? null : null,
  };
}

/**
 * Export Remotion d'un montage Timeline v2. Même workflow GitHub que Short (job version 2, composition Montage).
 */
export async function startMontageRender(
  uid: string,
  project: Project,
  format: CompositionFormat,
  backdrop: { mode: BackdropMode; color?: string } = { mode: "decor" },
): Promise<ProjectRender> {
  if (usesClassicShort(project)) throw new RenderError("format_invalid", "pipeline Short");
  if (!isCompositionFormat(format)) throw new RenderError("format_invalid", `format ${format}`);
  const issue = montageExportIssue(project.timeline, format);
  if (issue === "timeline_invalid") throw new RenderError("timeline_invalid", "timeline invalide");
  if (issue === "empty_timeline") throw new RenderError("empty_timeline", "timeline vide");
  if (issue === "too_long") throw new RenderError("too_long", "durée hors limite");
  if (issue) throw new RenderError("format_invalid", "format");
  const timeline = toTimelineV2(project.timeline.status === "valid" ? project.timeline.timeline : { version: 2, fps: 30, items: [] });
  const items = [...timeline.items];
  const seconds = montageDurationSeconds(items);
  const transparent = backdrop.mode === "transparent";
  const current = project.renderLibrary.find((item) => item.format === format && isRenderPending(item) && !isRenderStalled(item));
  if (current) throw new RenderError("already_running", "rendu déjà en cours");

  const renderId = randomBytes(16).toString("base64url");
  const title = project.topic.trim().slice(0, TITLE_MAX);
  const color = backdrop.mode === "solid" ? solidHex(backdrop.color ?? SOLID_BACKDROP_DEFAULT) ?? SOLID_BACKDROP_DEFAULT : null;
  const showCaptions = transparent ? false : timelineShowsCaptions(timeline, project.showCaptions);
  const assets: { path: string; file: string; chroma: boolean }[] = [];
  const jobItems: MontageJobItem[] = [];

  const addFile = async (storagePath: string, chroma: boolean): Promise<number> => {
    const ext = extensionOf(storagePath);
    if (!ext) throw new RenderError("asset_missing", "extension");
    const index = assets.length;
    const file = `asset-${index}.${ext}`;
    const path = `render-jobs/${renderId}.asset-${index}.${ext}`;
    assets.push({ path, file, chroma });
    await adminBucket().file(storagePath).copy(adminBucket().file(path));
    return index;
  };

  const backgroundIndex = new Map<string, number>();
  const musicIndex = new Map<string, number>();
  const alignmentIndex = new Map<string, number>();
  const signaturePayload = new Map<string, NonNullable<MontageJobItem["signature"]>>();

  try {
    if (usesLegacySoundtrack(items) && timeline.soundtrack) {
      const music = await getMusic(uid, timeline.soundtrack.musicId);
      if (!music) throw new RenderError("asset_missing", "musique");
      const assetIndex = await addFile(music.track.storagePath, false);
      jobItems.push({
        id: "soundtrack",
        type: "music",
        track: "music",
        start: 0,
        durationSeconds: seconds,
        volume: timeline.soundtrack.volume,
        trimStart: 0,
        assetIndex,
        chroma: false,
      });
    }

    for (const item of items) {
      let assetIndex: number | null = null;
      let chroma = false;
      if (item.media?.storagePath) {
        chroma = needsAvatarChroma(item.media.storagePath);
        assetIndex = await addFile(item.media.storagePath, chroma);
      } else if (item.backgroundId && !item.solidColor) {
        let index = backgroundIndex.get(item.backgroundId);
        if (index === undefined) {
          const background = await getBackground(uid, item.backgroundId);
          if (!background) throw new RenderError("asset_missing", "fond");
          index = await addFile(background.image.storagePath, false);
          backgroundIndex.set(item.backgroundId, index);
        }
        assetIndex = index;
      } else if (item.musicId) {
        let index = musicIndex.get(item.musicId);
        if (index === undefined) {
          const music = await getMusic(uid, item.musicId);
          if (!music) throw new RenderError("asset_missing", "musique");
          index = await addFile(music.track.storagePath, false);
          musicIndex.set(item.musicId, index);
        }
        assetIndex = index;
      }
      const mapped = jobItemFromTimeline(item, assetIndex, chroma);
      if (item.signatureId) {
        let signature = signaturePayload.get(item.signatureId);
        if (!signature) {
          const loaded = await getSignature(uid, item.signatureId);
          if (!loaded) throw new RenderError("asset_missing", "signature");
          let logoAssetIndex: number | null = null;
          if (loaded.logo) logoAssetIndex = await addFile(loaded.logo.storagePath, false);
          signature = {
            displayName: loaded.displayName,
            tagline: loaded.tagline,
            website: loaded.website,
            handle: loaded.handle,
            qrUrl: loaded.qrUrl,
            logoAssetIndex,
          };
          signaturePayload.set(item.signatureId, signature);
        }
        mapped.signature = signature;
      }
      if (item.type === "audio" && item.media?.storagePath) {
        const align = voiceAlignmentPath(item.media.storagePath);
        if (align) {
          let index = alignmentIndex.get(align);
          if (index === undefined) {
            const [exists] = await adminBucket().file(align).exists();
            if (exists) {
              index = await addFile(align, false);
              alignmentIndex.set(align, index);
            }
          }
          if (index !== undefined) mapped.alignmentAssetIndex = index;
        }
      }
      jobItems.push(mapped);
    }

    const job = {
      version: MONTAGE_JOB_VERSION,
      kind: "montage" as const,
      projectId: project.id,
      format,
      title,
      durationSeconds: seconds,
      backdrop: transparent ? "transparent" : color ? "solid" : "gradient",
      solidColor: color,
      showCaptions,
      assets,
      items: jobItems,
      outputPath: renderArchivePath(project.id, renderId, backdrop.mode),
    };
    await adminBucket()
      .file(jobPath(renderId))
      .save(JSON.stringify(job), { contentType: "application/json", resumable: false });
  } catch (error) {
    await cleanupJob(renderId);
    if (error instanceof RenderError) throw error;
    throw error;
  }

  let runId: number | null;
  try {
    runId = await dispatchWorkflow(renderId);
  } catch (error) {
    await cleanupJob(renderId);
    if (error instanceof RenderError) throw error;
    throw new RenderError("provider_error", "github dispatch réseau");
  }

  console.info("[render] montage dispatched", { format, renderId, runId });
  return {
    format,
    state: "queued",
    renderId,
    runId,
    avatarCompletedAt: "montage",
    submittedAt: new Date().toISOString(),
    completedAt: null,
    storagePath: renderArchivePath(project.id, renderId, backdrop.mode),
    durationSeconds: seconds,
    sizeBytes: null,
    renderSeconds: null,
    error: null,
    signatureId: null,
    signatureName: null,
    signatureCustomized: false,
    backgroundId: null,
    backgroundName: transparent ? "Transparent" : color ? `Couleur ${color}` : "Timeline",
    backdrop: backdrop.mode,
    solidColor: color,
    showTitle: false,
    showCaptions,
    musicId: timeline.soundtrack?.musicId ?? null,
    musicName: null,
    musicVolume: timeline.soundtrack?.volume ?? null,
  };
}

const failed = (render: ProjectRender, error: string): ProjectRender => ({
  ...render,
  state: "failed",
  error,
  completedAt: new Date().toISOString(),
});

type RunStatus = { status: string | null; conclusion: string | null };

/** État de l'exécution GitHub ; null si inconnu (pas d'identifiant, erreur passagère). */
async function runStatus(runId: number | null): Promise<RunStatus | null> {
  if (runId === null) return null;
  try {
    const response = await fetch(`${GITHUB_API}/repos/${REPOSITORY}/actions/runs/${runId}`, {
      headers: githubHeaders(),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!response.ok) {
      await response.body?.cancel();
      console.warn("[render] run status failed", response.status);
      return null;
    }
    const data = (await response.json()) as { status?: unknown; conclusion?: unknown };
    return {
      status: typeof data.status === "string" ? data.status : null,
      conclusion: typeof data.conclusion === "string" ? data.conclusion : null,
    };
  } catch {
    console.warn("[render] run status failed", "réseau");
    return null;
  }
}

/** Marge avant `submittedAt` pour la recherche : l'exécution est créée par GitHub juste après la demande. */
const RUN_LOOKUP_MARGIN_MS = 2 * 60 * 1000;

/**
 * Retrouve l'exécution d'un rendu par son titre (`run-name: Rendu {render_id}` dans render.yml),
 * quand l'API de lancement n'a pas renvoyé son identifiant (réponse 204). Null si pas encore visible.
 * Doc : docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
 */
async function findRunId(render: ProjectRender): Promise<number | null> {
  const since = new Date(Date.parse(render.submittedAt) - RUN_LOOKUP_MARGIN_MS).toISOString();
  const query = new URLSearchParams({ event: "workflow_dispatch", created: `>=${since}`, per_page: "50" });
  try {
    const response = await fetch(
      `${GITHUB_API}/repos/${REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/runs?${query}`,
      { headers: githubHeaders(), signal: AbortSignal.timeout(15_000), cache: "no-store" },
    );
    if (!response.ok) {
      await response.body?.cancel();
      console.warn("[render] run lookup failed", response.status);
      return null;
    }
    const data = (await response.json()) as { workflow_runs?: { id?: unknown; display_title?: unknown }[] };
    const title = `Rendu ${render.renderId}`;
    const run = data.workflow_runs?.find((item) => item.display_title === title);
    return typeof run?.id === "number" ? run.id : null;
  } catch {
    console.warn("[render] run lookup failed", "réseau");
    return null;
  }
}

/** Fichier de résultat écrit par render-job.mjs ; null s'il n'existe pas encore. */
async function readResult(renderId: string): Promise<Record<string, unknown> | null> {
  const file = adminBucket().file(resultPath(renderId));
  const [exists] = await file.exists();
  if (!exists) return null;
  const [content] = await file.download();
  try {
    const data = JSON.parse(content.toString("utf8"));
    return typeof data === "object" && data ? data : {};
  } catch {
    return {};
  }
}

/** Supprime les fichiers de travail d'un rendu terminé ; un échec ici n'empêche rien (nettoyés aussi avec le projet). */
async function cleanupJob(renderId: string) {
  await adminBucket()
    .deleteFiles({ prefix: `render-jobs/${renderId}.` })
    .catch(() => console.warn("[render] cleanup failed"));
}

/**
 * Met à jour un rendu en cours à partir de son fichier de résultat et de l'exécution GitHub (gratuit).
 * Renvoie null si rien n'a changé. Le propriétaire du projet doit avoir été vérifié par getProject.
 */
async function outputFileMeta(path: string | null): Promise<{ sizeBytes: number } | null> {
  if (!path) return null;
  const file = adminBucket().file(path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [metadata] = await file.getMetadata();
  return { sizeBytes: Number(metadata.size ?? 0) };
}

async function completeFromStorage(render: ProjectRender, projectId: string, renderSeconds: number | null): Promise<ProjectRender> {
  const expected = render.storagePath ?? renderOutputPath(projectId, render.format, render.backdrop);
  await cleanupJob(render.renderId);
  const meta = await outputFileMeta(expected);
  return {
    ...render,
    state: "done",
    storagePath: expected,
    sizeBytes: meta?.sizeBytes ?? render.sizeBytes ?? null,
    renderSeconds,
    error: null,
    completedAt: new Date().toISOString(),
  };
}

export async function refreshRender(projectId: string, render: ProjectRender): Promise<ProjectRender | null> {
  if (
    render.state === "failed" &&
    typeof render.error === "string" &&
    render.error.includes("sans résultat")
  ) {
    const expected = render.storagePath ?? renderOutputPath(projectId, render.format, render.backdrop);
    const meta = await outputFileMeta(expected);
    if (meta) return completeFromStorage({ ...render, storagePath: expected }, projectId, render.renderSeconds ?? null);
  }
  if (!isRenderPending(render)) return null;

  // L'exécution d'abord, le résultat ensuite : le script écrit son résultat avant la fin de l'exécution,
  // donc une exécution terminée sans résultat signifie vraiment que le script n'a pas pu l'écrire.
  // Sans identifiant (lancement en 204), on le cherche par le titre de l'exécution, puis on l'enregistre.
  const foundRunId = render.runId === null ? await findRunId(render) : null;
  if (foundRunId !== null) render = { ...render, runId: foundRunId };
  const run = await runStatus(render.runId);
  const result = await readResult(render.renderId);

  if (result?.state === "done") {
    const expected = render.storagePath ?? renderOutputPath(projectId, render.format, render.backdrop);
    // Le chemin vient d'un fichier écrit par le workflow : on n'accepte que celui attendu pour ce projet et ce format.
    if (result.outputPath !== expected) return failed(render, "Le rendu a renvoyé un fichier inattendu.");
    await cleanupJob(render.renderId);
    console.info("[render] done", { format: render.format, renderId: render.renderId, seconds: result.renderSeconds });
    return {
      ...render,
      state: "done",
      storagePath: expected,
      sizeBytes: typeof result.sizeBytes === "number" ? result.sizeBytes : null,
      renderSeconds: typeof result.renderSeconds === "number" ? result.renderSeconds : null,
      error: null,
      completedAt: new Date().toISOString(),
    };
  }
  if (result) {
    await cleanupJob(render.renderId);
    const step = typeof result.step === "string" ? result.step.slice(0, 120) : "étape inconnue";
    return failed(render, `Le rendu a échoué (${step}).`);
  }

  if (run?.status === "completed" && run.conclusion === "success") {
    const expected = render.storagePath ?? renderOutputPath(projectId, render.format, render.backdrop);
    const meta = await outputFileMeta(expected);
    if (meta) {
      console.info("[render] done from storage", { format: render.format, renderId: render.renderId });
      return completeFromStorage({ ...render, storagePath: expected }, projectId, null);
    }
  }
  if (run?.status === "completed") {
    await cleanupJob(render.renderId);
    return failed(render, `Le workflow s'est terminé sans résultat (${run.conclusion ?? "inconnu"}).`);
  }
  if (isRenderStalled(render)) {
    await cleanupJob(render.renderId);
    return failed(render, "Le rendu n'a pas abouti dans le délai prévu.");
  }
  if (run?.status === "in_progress" && render.state !== "running") return { ...render, state: "running" };
  // Rien d'autre n'a changé, mais l'identifiant retrouvé doit être enregistré pour ne plus le chercher.
  return foundRunId !== null ? render : null;
}

/** Liens temporaires de lecture et de téléchargement du MP4 final (URL signées V4, gratuites). */
export async function renderUrls(
  render: ProjectRender,
  topic: string,
): Promise<{ url: string; downloadUrl: string; expiresAt: string } | null> {
  if (render.state !== "done" || !render.storagePath) return null;
  // Même nom pour « Télécharger » et pour l'enregistrement depuis le lecteur : celui du projet.
  const type = renderContentType(render.storagePath);
  const name = videoFileName(topic, render.format, undefined, type === "video/webm" ? "webm" : "mp4");
  const [play, download] = await Promise.all([
    signedReadUrl(render.storagePath, RENDER_URL_TTL_SECONDS, type, contentDisposition("inline", name)),
    signedReadUrl(render.storagePath, RENDER_URL_TTL_SECONDS, type, contentDisposition("attachment", name)),
  ]);
  return { url: play.url, downloadUrl: download.url, expiresAt: play.expiresAt };
}

