// Vidéo « Chris qui parle » d'un projet (Kling AI Avatar v2 Pro sur fal.ai), une par format, sur fond vert.
// Partagé entre le serveur et le navigateur : aucun secret ici.
import { avatarJustFinished } from "./avatar-refresh";
import { sameAnimationPrompt } from "./animation";
import { DEFAULT_APPEARANCE, sameAppearance, type Appearance, type Framing, type Pose } from "./appearance";
import type { VideoFormat } from "./schema";
import type { Voice } from "./voice";

/** Tarif relevé le 2026-11-23 sur fal.ai/models/fal-ai/kling-video/ai-avatar/v2/pro : facturé à la seconde de vidéo produite. */
export const AVATAR_PRICE_PER_SECOND_USD = 0.115;

/** Silence que Kling ajoute en fin de vidéo (mesuré au spike du 2026-11-22) : il est facturé aussi. */
export const AVATAR_BILLED_TAIL_SECONDS = 1.6;

/** Temps de génération observé au spike : environ 40 s par seconde de vidéo. Sert seulement à l'affichage. */
export const AVATAR_GENERATION_SECONDS_PER_SECOND = 40;

/**
 * Au-delà, un travail dont fal n'a annoncé aucune vidéo est considéré comme bloqué : le serveur interroge fal une
 * dernière fois avant de le déclarer en échec. Le projet peut alors être relancé ou supprimé.
 */
export const AVATAR_STALL_AFTER_MS = 3 * 60 * 60 * 1000;

/** Durée pendant laquelle fal garde le fichier produit : tant qu'elle court, la copie vers Storage peut être retentée. */
export const AVATAR_OUTPUT_KEPT_MS = 24 * 60 * 60 * 1000;

/** queued et running : travail chez fal ; done : MP4 copié dans Storage ; failed : erreur renvoyée par fal ou par la copie. */
export type AvatarState = "queued" | "running" | "done" | "failed";

/** Vidéo annoncée par fal, pas encore copiée dans Storage. */
export interface FalOutput {
  url: string;
  durationSeconds: number | null;
  receivedAt: string;
}

/** Métadonnées enregistrées sur le projet. Le MP4 reste privé dans Storage. */
export interface AvatarVideo {
  format: VideoFormat;
  state: AvatarState;
  /** Identifiant de la file fal, pour suivre le travail depuis n'importe quelle requête. */
  requestId: string;
  /** Date de génération de la voix utilisée : si la voix est régénérée, la vidéo est périmée. */
  voiceGeneratedAt: string;
  /** Durée de la voix envoyée, base de l'estimation. */
  voiceSeconds: number;
  estimatedCostUsd: number;
  submittedAt: string;
  completedAt: string | null;
  /** Chemin du MP4 dans le bucket ; servi au navigateur uniquement par URL signée temporaire. */
  storagePath: string | null;
  /** Durée réelle renvoyée par fal, qui sert au coût réel. */
  durationSeconds: number | null;
  costUsd: number | null;
  /** Message d'erreur lisible, sans détail technique sensible. */
  error: string | null;
  /** Tenue et pose de Chris utilisées ; absentes sur les vidéos d'avant les tenues (T-shirt gris, debout). */
  outfit?: string;
  pose?: Pose;
  /** Cadrage de l'image de référence utilisée ; absent sur les vidéos assises et sur celles d'avant le plan en pied. */
  framing?: Framing;
  /** Instruction d'animation envoyée à Kling. Absente : aucune, comme avant ce champ. */
  animationPrompt?: string;
  /** Présente seulement entre l'annonce de fal et la fin de la copie. */
  falOutput?: FalOutput;
}

/** Une entrée par format déjà lancé. */
export type AvatarVideos = Partial<Record<VideoFormat, AvatarVideo>>;

export const avatarCostUsd = (videoSeconds: number) => videoSeconds * AVATAR_PRICE_PER_SECOND_USD;

/** Estimation avant génération : durée de la voix plus la fin silencieuse facturée. */
export const estimateAvatarSeconds = (voiceSeconds: number) => voiceSeconds + AVATAR_BILLED_TAIL_SECONDS;
export const estimateAvatarCostUsd = (voiceSeconds: number) => avatarCostUsd(estimateAvatarSeconds(voiceSeconds));
export const estimateAvatarMinutes = (voiceSeconds: number) =>
  Math.max(1, Math.ceil((estimateAvatarSeconds(voiceSeconds) * AVATAR_GENERATION_SECONDS_PER_SECOND) / 60));

export const isAvatarPending = (video: AvatarVideo) => video.state === "queued" || video.state === "running";

/**
 * Vrai si un travail en cours a dépassé son délai : 3 h après le lancement tant que fal n'a rien annoncé,
 * puis 24 h après l'annonce de la vidéo, quand fal supprime le fichier.
 */
export function isAvatarStalled(video: AvatarVideo, now = Date.now()) {
  if (!isAvatarPending(video)) return false;
  if (video.falOutput) return now - Date.parse(video.falOutput.receivedAt) > AVATAR_OUTPUT_KEPT_MS;
  return now - Date.parse(video.submittedAt) > AVATAR_STALL_AFTER_MS;
}

/** Tenue et pose avec lesquelles la vidéo a été générée. */
export const avatarAppearance = (video: AvatarVideo): Appearance =>
  video.outfit && video.pose ? { outfit: video.outfit, pose: video.pose } : DEFAULT_APPEARANCE;

/** Vrai si la vidéo a été générée avec une autre tenue ou une autre pose que celles du projet, ou si le projet n'en a pas. */
export const isAvatarOtherAppearance = (video: AvatarVideo, appearance: Appearance | null) =>
  !appearance || !sameAppearance(avatarAppearance(video), appearance);

/** Vrai si la vidéo ne correspond plus à la voix, à la tenue, à la pose, ou à l'instruction d'animation. */
export const isAvatarStale = (video: AvatarVideo, voice: Voice | null, appearance: Appearance | null, animationPrompt = "") =>
  !voice ||
  video.voiceGeneratedAt !== voice.generatedAt ||
  isAvatarOtherAppearance(video, appearance) ||
  !sameAnimationPrompt(video.animationPrompt, animationPrompt);

/** Chemin privé du MP4 d'un format : `9:16` devient `avatar-9x16.mp4`. */
export const avatarStoragePath = (projectId: string, format: VideoFormat) =>
  `projects/${projectId}/avatar-${format.replace(":", "x")}.mp4`;

/** Vrai si une vidéo est en cours chez fal (hors travail bloqué) : la voix et le projet ne doivent pas changer pendant ce temps. */
export const hasActiveAvatar = (avatars: AvatarVideos, now = Date.now()) =>
  Object.values(avatars).some((video) => isAvatarPending(video) && !isAvatarStalled(video, now));

export { avatarJustFinished };
