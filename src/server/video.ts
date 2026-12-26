import "server-only";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { ApiError } from "@fal-ai/client";
import { appearanceCharacter, outfitPose, type Appearance } from "@/features/projects/appearance";
import { KLING_PROMPT_MAX, klingAvatarPrompt, readAnimationPrompt } from "@/features/projects/animation";
import type { Project, VideoFormat } from "@/features/projects/schema";
import { isUnison, sceneSpeakers, type Speaker } from "@/features/projects/script";
import {
  AVATAR_OUTPUT_KEPT_MS,
  avatarCostUsd,
  avatarKey,
  estimateAvatarCostUsd,
  isAvatarPending,
  isAvatarStalled,
  sceneNumber,
  type AvatarVideo,
  type FalOutput,
  avatarAppearance,
  videoStoragePath,
} from "@/features/projects/video";
import { contentDisposition, videoFileName } from "./file-name";
import { adminBucket } from "./firebase-admin";
import { AVATAR_ENDPOINT, falClient } from "./providers/fal";

// Vidéo de Chris qui parle : Kling AI Avatar v2 Pro via la file d'attente fal (image + voix → MP4 sur fond vert).
// Doc vérifiée le 2026-11-23 : fal.ai/models/fal-ai/kling-video/ai-avatar/v2/pro/api et fal.ai/docs/model-apis/model-endpoints/queue
// La vidéo revient de deux façons : fal appelle l'application quand elle est prête (/api/webhooks/fal), et la page du
// projet interroge fal tant qu'elle est ouverte. La seconde rattrape la première.

/** Validité des liens signés envoyés à fal pour lire l'image et la voix. */
const INPUT_URL_TTL_SECONDS = 2 * 60 * 60;

/** Si le travail n'a pas démarré avant ce délai, fal l'abandonne : les liens signés seraient expirés. */
const START_TIMEOUT_SECONDS = 100 * 60;

/** fal supprime la vidéo produite après 24 h ; on la copie dans Storage dès qu'elle est prête. */
const OUTPUT_LIFECYCLE = JSON.stringify({ expiration_duration_seconds: AVATAR_OUTPUT_KEPT_MS / 1000 });

/** Garde-fou de taille au téléchargement : le spike donnait environ 1 Mo par seconde, 90 s font donc environ 90 Mo. */
const MAX_VIDEO_BYTES = 400 * 1024 * 1024;

/** Durée de validité d'un lien de lecture dans l'app. */
export const AVATAR_URL_TTL_SECONDS = 15 * 60;

/** Erreur métier : `code` est renvoyé au navigateur, jamais le détail du fournisseur. */
export class AvatarGenerationError extends Error {
  constructor(
    readonly code:
      | "voice_missing"
      | "appearance_missing"
      | "format_invalid"
      | "scene_invalid"
      | "scene_voice_missing"
      | "speaker_invalid"
      | "already_running"
      | "reference_missing"
      | "prompt_invalid"
      | "provider_busy"
      | "provider_error",
    detail: string,
  ) {
    super(detail);
  }
}

/** Statut HTTP renvoyé pour chaque erreur métier. */
export const AVATAR_ERROR_STATUS: Record<AvatarGenerationError["code"], number> = {
  voice_missing: 409,
  appearance_missing: 409,
  format_invalid: 422,
  scene_invalid: 422,
  scene_voice_missing: 409,
  speaker_invalid: 422,
  already_running: 409,
  prompt_invalid: 422,
  reference_missing: 500,
  provider_busy: 503,
  provider_error: 502,
};

/**
 * Image de référence de Chris pour une tenue, une pose et un format :
 * même chemin dans le dépôt et dans le bucket (npm run upload:character).
 */
function referencePath(appearance: Appearance, format: VideoFormat): string {
  const path = outfitPose(appearance)?.referenceImages[format];
  if (!path) throw new AvatarGenerationError("reference_missing", `pas d'image pour ${appearance.outfit} ${appearance.pose} ${format}`);
  return path;
}

/** Lien de lecture signé V4 (gratuit, signé localement avec la clé du compte de service). */
export async function signedReadUrl(path: string, ttlSeconds: number, responseType?: string, responseDisposition?: string) {
  const expires = Date.now() + ttlSeconds * 1000;
  const [url] = await adminBucket()
    .file(path)
    .getSignedUrl({ version: "v4", action: "read", expires, responseType, responseDisposition });
  return { url, expiresAt: new Date(expires).toISOString() };
}

/**
 * Adresse que fal appelle quand la vidéo est prête, sur le domaine de production (variable fournie par Vercel).
 * Absente en local : seul le suivi de la page récupère alors la vidéo.
 */
function webhookUrl(projectId: string, format: VideoFormat, scene: number | null, speaker: Speaker): string | undefined {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!host) return undefined;
  const search = new URLSearchParams({ project: projectId, format });
  // Clip d'une réplique : le webhook doit retrouver la bonne entrée, dans la bonne carte.
  if (scene != null) {
    search.set("scene", sceneNumber(scene));
    search.set("speaker", speaker);
  }
  return `https://${host}/api/webhooks/fal?${search}`;
}

/**
 * Lance la génération d'un format chez fal (un appel facturé, environ 0,115 $ par seconde de vidéo).
 * Ne fait qu'inscrire le travail dans la file : le résultat se récupère ensuite avec refreshAvatar.
 * Le propriétaire du projet doit avoir été vérifié par getProject ; l'appelant enregistre le résultat avec saveAvatar.
 */
export async function startAvatar(
  project: Project,
  format: VideoFormat,
  scene: number | null = null,
  asked: Speaker | null = null,
  hooks?: { onBilledAttempt?: () => void },
): Promise<AvatarVideo> {
  const voice = project.voice;
  if (!voice) throw new AvatarGenerationError("voice_missing", "pas de voix");
  if (!project.formats.includes(format)) throw new AvatarGenerationError("format_invalid", `format ${format} non choisi`);

  // Clip d'une réplique : sa voix seule, donc jamais de silence envoyé à Kling, et le personnage qui la dit.
  const line = scene == null ? null : project.script?.scenes[scene];
  if (scene != null && !line) throw new AvatarGenerationError("scene_invalid", `réplique ${scene + 1} absente du script`);
  const timing = scene == null ? null : voice.scenes?.[scene];
  if (scene != null && !timing?.storagePath) {
    throw new AvatarGenerationError("scene_voice_missing", `pas de voix pour la réplique ${scene + 1}`);
  }

  // Une réplique dite à deux voix a un clip par personnage : l'appelant dit lequel il lance.
  const roles = line ? sceneSpeakers(line) : (["main"] as const);
  if (asked && !roles.includes(asked)) {
    throw new AvatarGenerationError("speaker_invalid", `la réplique ${(scene ?? 0) + 1} n'est pas dite par ${asked}`);
  }
  if (!asked && roles.length > 1) {
    throw new AvatarGenerationError("speaker_invalid", `réplique ${(scene ?? 0) + 1} dite à deux voix : locuteur à préciser`);
  }
  const speaker: Speaker = asked ?? roles[0]!;
  const unison = speaker === "partner" && line != null && isUnison(line);
  const audioPath = (unison ? timing?.unisonStoragePath : timing?.storagePath) ?? voice.storagePath;
  if (unison && !timing?.unisonStoragePath) {
    throw new AvatarGenerationError("scene_voice_missing", `pas de seconde voix pour la réplique ${scene! + 1}`);
  }
  const voiceSeconds = timing ? Math.round((timing.end - timing.start) * 1000) / 1000 : voice.durationSeconds;

  const siblings = speaker === "partner" ? project.partnerAvatars : project.avatars;
  const current = siblings[avatarKey(format, scene)];
  if (current && isAvatarPending(current) && !isAvatarStalled(current)) {
    throw new AvatarGenerationError("already_running", "génération déjà en cours");
  }

  const appearance = speaker === "partner" ? project.partner : project.appearance;
  if (!appearance) throw new AvatarGenerationError("appearance_missing", "aucune tenue choisie");
  const instructions = readAnimationPrompt(project.animationPrompt);
  if (instructions === null) throw new AvatarGenerationError("prompt_invalid", "instruction trop longue");
  const prompt = klingAvatarPrompt(instructions, {
    pose: appearance.pose,
    framing: outfitPose(appearance)?.framing,
    character: appearanceCharacter(appearance),
  });
  if (prompt && prompt.length > KLING_PROMPT_MAX) throw new AvatarGenerationError("prompt_invalid", "instruction trop longue");
  const imagePath = referencePath(appearance, format);
  const framing = outfitPose(appearance)?.framing;
  const [exists] = await adminBucket().file(imagePath).exists();
  if (!exists) throw new AvatarGenerationError("reference_missing", "image absente du bucket");

  // Liens signés localement avec la clé du compte de service (gratuit) ; fal les lit sans autre accès au bucket.
  const [image, audio] = await Promise.all([
    signedReadUrl(imagePath, INPUT_URL_TTL_SECONDS),
    signedReadUrl(audioPath, INPUT_URL_TTL_SECONDS),
  ]);

  let requestId: string;
  try {
    const queued = await falClient().queue.submit(AVATAR_ENDPOINT, {
      input: { image_url: image.url, audio_url: audio.url, ...(prompt ? { prompt } : {}) },
      startTimeout: START_TIMEOUT_SECONDS,
      headers: { "X-Fal-Object-Lifecycle-Preference": OUTPUT_LIFECYCLE },
      webhookUrl: webhookUrl(project.id, format, scene, speaker),
    });
    requestId = queued.request_id;
    hooks?.onBilledAttempt?.();
  } catch (error) {
    // Le corps d'erreur fal peut citer les URL signées : on ne garde que le statut.
    const status = error instanceof ApiError ? error.status : 0;
    if (status === 429) throw new AvatarGenerationError("provider_busy", "fal 429");
    throw new AvatarGenerationError("provider_error", `fal submit ${status || "réseau"}`);
  }

  const estimatedCostUsd = Math.round(estimateAvatarCostUsd(voiceSeconds) * 1000) / 1000;
  console.info("[video] submitted", { format, scene, speaker, unison, ...appearance, requestId, voiceSeconds, estimatedCostUsd });
  return {
    format,
    state: "queued",
    requestId,
    voiceGeneratedAt: voice.generatedAt,
    voiceSeconds,
    estimatedCostUsd,
    submittedAt: new Date().toISOString(),
    completedAt: null,
    storagePath: null,
    durationSeconds: null,
    costUsd: null,
    error: null,
    outfit: appearance.outfit,
    pose: appearance.pose,
    // Firestore refuse les valeurs undefined : le champ n'existe que s'il est connu.
    ...(scene == null ? {} : { scene, speaker }),
    ...(unison ? { unison: true } : {}),
    ...(framing && { framing }),
    ...(instructions ? { animationPrompt: instructions } : {}),
  };
}

const failed = (video: AvatarVideo, error: string): AvatarVideo => ({
  ...video,
  state: "failed",
  error,
  completedAt: new Date().toISOString(),
});

/** Accepte seulement une URL https du CDN de fal, pour ne jamais télécharger autre chose côté serveur. */
function isFalMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "fal.media" || url.hostname.endsWith(".fal.media"));
  } catch {
    return false;
  }
}

/** Refus du CDN de fal au téléchargement. */
class DownloadError extends Error {
  constructor(readonly status: number) {
    super(`téléchargement ${status}`);
  }
}

/** Vidéo exploitable dans une réponse du modèle (file d'attente ou webhook), sinon null. */
function readOutput(data: unknown): FalOutput | null {
  const { video, duration } = (data ?? {}) as { video?: { url?: unknown } | null; duration?: unknown };
  const url = video?.url;
  if (!isFalMediaUrl(url)) return null;
  const durationSeconds = typeof duration === "number" && duration > 0 ? Math.round(duration * 1000) / 1000 : null;
  return { url, durationSeconds, receivedAt: new Date().toISOString() };
}

/** Copie le MP4 de fal vers Storage en flux (pas tout en mémoire), en privé, avec une limite de taille. */
async function copyToStorage(sourceUrl: string, storagePath: string): Promise<number> {
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(240_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new DownloadError(response.status);
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_VIDEO_BYTES) {
    await response.body.cancel();
    throw new Error("vidéo trop lourde");
  }

  let bytes = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      callback(bytes > MAX_VIDEO_BYTES ? new Error("vidéo trop lourde") : null, chunk);
    },
  });
  const file = adminBucket().file(storagePath);
  // Aucun jeton de téléchargement Firebase : lecture uniquement par URL signée côté serveur.
  await pipeline(
    Readable.fromWeb(response.body as WebReadableStream<Uint8Array>),
    limiter,
    file.createWriteStream({ resumable: false, contentType: "video/mp4", metadata: { cacheControl: "private, no-store" } }),
  );
  if (bytes === 0) throw new Error("vidéo vide");
  return bytes;
}

/**
 * Copie dans Storage la vidéo annoncée par fal. Si la copie échoue, l'adresse reste enregistrée avec le travail
 * pour un nouvel essai ; renvoie null quand il n'y a rien de nouveau à enregistrer.
 */
async function collectAvatar(projectId: string, video: AvatarVideo, output: FalOutput): Promise<AvatarVideo | null> {
  const waiting: AvatarVideo = { ...video, state: "running", falOutput: output };
  const storagePath = videoStoragePath(projectId, video);
  try {
    const bytes = await copyToStorage(output.url, storagePath);
    const { durationSeconds } = output;
    const costUsd = durationSeconds === null ? null : Math.round(avatarCostUsd(durationSeconds) * 1000) / 1000;
    console.info("[video] usage", { format: video.format, scene: video.scene, requestId: video.requestId, seconds: durationSeconds, costUsd, bytes });
    const done: AvatarVideo = { ...video, state: "done", storagePath, durationSeconds, costUsd, error: null, completedAt: new Date().toISOString() };
    delete done.falOutput;
    return done;
  } catch (error) {
    console.warn("[video] copy failed", error instanceof Error ? error.message : "inconnu");
    const gone = error instanceof DownloadError && [403, 404, 410].includes(error.status);
    if (gone || isAvatarStalled(waiting)) return failed(waiting, "La vidéo n'a pas pu être récupérée chez fal.");
    // La vidéo reste chez fal 24 h : on réessaiera la copie au prochain suivi.
    return video.falOutput ? null : waiting;
  }
}

/**
 * Met à jour un format en cours à partir de la file fal (gratuit) et, quand c'est fini, copie la vidéo dans Storage.
 * Renvoie null si rien n'a changé. L'appelant vérifie le droit d'accès (propriétaire, ou appel signé par fal)
 * et enregistre le résultat avec updateAvatar.
 */
export async function refreshAvatar(projectId: string, video: AvatarVideo): Promise<AvatarVideo | null> {
  if (!isAvatarPending(video)) return null;
  if (video.falOutput) return collectAvatar(projectId, video, video.falOutput);
  // Passé le délai, on interroge encore fal avant de déclarer l'échec : la vidéo peut y attendre.
  const overdue = isAvatarStalled(video);

  const fal = falClient();
  let status;
  try {
    status = await fal.queue.status(AVATAR_ENDPOINT, { requestId: video.requestId, abortSignal: AbortSignal.timeout(20_000) });
  } catch (error) {
    // 404 : fal ne connaît plus ce travail (résultat expiré). Sinon on réessaiera au prochain suivi.
    if (error instanceof ApiError && error.status === 404) return failed(video, "fal ne retrouve plus cette génération.");
    console.warn("[video] status failed", error instanceof ApiError ? error.status : "réseau");
    return null;
  }

  if (status.status === "IN_QUEUE" || status.status === "IN_PROGRESS") {
    if (overdue) return failed(video, "La génération n'a pas abouti dans le délai prévu.");
    return status.status === "IN_QUEUE" || video.state === "running" ? null : { ...video, state: "running" };
  }

  let data: unknown;
  try {
    const result = await fal.queue.result(AVATAR_ENDPOINT, { requestId: video.requestId, abortSignal: AbortSignal.timeout(30_000) });
    data = result.data;
  } catch (error) {
    if (error instanceof ApiError) {
      console.warn("[video] generation failed", { requestId: video.requestId, status: error.status });
      // Le travail est terminé : une erreur ici est un échec de génération (entrée refusée, contrôle de sécurité…),
      // sauf surcharge passagère de fal, où l'on réessaiera au prochain suivi.
      if (![429, 502, 503, 504].includes(error.status)) return failed(video, `fal n'a pas pu générer la vidéo (${error.status}).`);
    }
    return null;
  }

  const output = readOutput(data);
  if (!output) return failed(video, "fal n'a pas renvoyé de vidéo exploitable.");
  return collectAvatar(projectId, video, output);
}

/** Corps d'un appel de fal à la fin d'un travail. */
export interface FalCall {
  request_id?: unknown;
  gateway_request_id?: unknown;
  status?: unknown;
  payload?: unknown;
}

/**
 * Ce que l'appel de fal change à la vidéo suivie. Renvoie null pour un appel à ignorer : autre travail, vidéo déjà
 * récupérée, échec répété. Une annonce de réussite reprend aussi un travail déclaré en échec faute de nouvelles.
 * Sans vidéo lisible dans l'appel, la vidéo est renvoyée telle quelle : refreshAvatar la demandera à fal.
 */
export function applyFalCall(video: AvatarVideo, call: FalCall): AvatarVideo | null {
  if (call.request_id !== video.requestId && call.gateway_request_id !== video.requestId) return null;
  if (video.state === "done") return null;
  if (call.status === "ERROR") {
    // Le détail de l'erreur fal peut citer les URL signées : on ne le garde pas.
    return isAvatarPending(video) && !video.falOutput ? failed(video, "fal n'a pas pu générer la vidéo.") : null;
  }
  if (call.status !== "OK") return null;
  const output = readOutput(call.payload);
  if (!output) return isAvatarPending(video) ? video : null;
  return { ...video, state: "running", error: null, completedAt: null, falOutput: output };
}

/** Lien de lecture temporaire du MP4 (URL signée V4, gratuite). Le propriétaire doit avoir été vérifié par getProject. */
export async function avatarUrl(video: AvatarVideo, topic: string): Promise<{ url: string; expiresAt: string } | null> {
  if (video.state !== "done" || !video.storagePath) return null;
  const character = appearanceCharacter(avatarAppearance(video));
  const name = videoFileName(topic, video.format, video.scene == null ? character : `${character}-${sceneNumber(video.scene)}`);
  return signedReadUrl(video.storagePath, AVATAR_URL_TTL_SECONDS, "video/mp4", contentDisposition("inline", name));
}
