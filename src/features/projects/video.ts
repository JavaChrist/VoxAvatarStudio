// Vidéo « Chris qui parle » d'un projet (Kling AI Avatar v2 Pro sur fal.ai), une par format, sur fond vert.
// Partagé entre le serveur et le navigateur : aucun secret ici.
import { avatarJustFinished } from "./avatar-refresh.ts";
import { sameAnimationPrompt } from "./animation.ts";
import { DEFAULT_APPEARANCE, sameAppearance, type Appearance, type Framing, type Pose } from "./appearance.ts";
import type { VideoFormat } from "./schema";
import { speakersOf, type SceneSpeaker, type Speaker } from "./script.ts";
import type { Voice } from "./voice";
import { estimateAvatarSeconds } from "./pricing.ts";

export {
  AVATAR_PRICE_PER_SECOND_USD,
  AVATAR_BILLED_TAIL_SECONDS,
  avatarCostUsd,
  estimateAvatarSeconds,
  estimateAvatarCostUsd,
} from "./pricing.ts";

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
  /**
   * Réplique couverte par ce clip, à partir de 0. Absente : le clip couvre toute la voix, comme pour un projet
   * à un seul personnage. Un duo a un clip par réplique, pour ne jamais envoyer de silence à Kling.
   */
  scene?: number;
  /** Qui parle dans ce clip. Absent : le personnage principal, comme avant le duo. */
  speaker?: Speaker;
  /**
   * Clip du second personnage sur une réplique dite par les deux à la fois : son MP4 prend le suffixe `-duo`,
   * la scène en ayant deux. Absent : la réplique n'a qu'un locuteur.
   */
  unison?: boolean;
  /** Présente seulement entre l'annonce de fal et la fin de la copie. */
  falOutput?: FalOutput;
  /** Hold 01D.2. Absent sur les vidéos d'avant le raccord. */
  holdId?: string;
}

/**
 * Une entrée par clip déjà lancé. La clé est le format seul quand le clip couvre toute la voix, et
 * « format#NN » pour le clip d'une réplique : un duo en a un par scène, rangé dans la carte de son locuteur.
 */
export type AvatarVideos = Record<string, AvatarVideo>;

/** Numéro de réplique affiché et stocké : « 01 » pour la première. */
export const sceneNumber = (scene: number) => String(scene + 1).padStart(2, "0");

/** Clé d'un clip dans la carte des vidéos. */
export const avatarKey = (format: VideoFormat, scene?: number | null) =>
  scene == null ? format : `${format}#${sceneNumber(scene)}`;

/** Clé d'un clip déjà enregistré : son emplacement dans la carte de son personnage. */
export const videoKey = (video: AvatarVideo) => avatarKey(video.format, video.scene);

/**
 * Clé de lecture d'un clip : les deux cartes se partagent la même clé, mais une réplique dite à deux voix a un clip
 * dans chacune. Le clip du second personnage prend donc le suffixe -duo, comme son MP4.
 */
export const videoPlaybackKey = (video: AvatarVideo) => `${videoKey(video)}${video.unison === true ? "-duo" : ""}`;

/**
 * Relit une clé reçue d'ailleurs (le webhook fal). Renvoie null si elle n'a pas la forme attendue ; le format
 * lui-même est vérifié par l'appelant, qui connaît les formats du projet.
 */
export function readAvatarKey(key: string): { format: string; scene: number | null } | null {
  const parts = key.split("#");
  if (parts.length > 2 || !parts[0]) return null;
  if (parts.length === 1) return { format: parts[0], scene: null };
  if (!/^\d{2}$/.test(parts[1]!)) return null;
  const scene = Number(parts[1]) - 1;
  return scene >= 0 ? { format: parts[0], scene } : null;
}

/** Carte où ranger le clip : le second personnage a la sienne (partnerAvatars). */
export const avatarSpeaker = (video: AvatarVideo): Speaker => video.speaker ?? "main";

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

/** Clip d'une réplique du duo : la vidéo trouvée pour son locuteur, et sa place sur la voix. */
export interface DuoClip {
  scene: number;
  speaker: Speaker;
  video: AvatarVideo;
  /** Secondes depuis le début de la voix. */
  start: number;
  end: number;
}

/**
 * Clips à monter pour un duo, une réplique après l'autre, ou null s'il en manque un.
 * `speakers` donne le locuteur de chaque scène (sceneSpeaker du script) ; la voix donne le minutage.
 * Une réplique dite à deux voix donne deux clips sur la même place : une bouche par personnage.
 * La fraîcheur n'est pas vérifiée ici : isDuoStale s'en charge, apparence par apparence.
 */
export function duoClips(
  avatars: AvatarVideos,
  partnerAvatars: AvatarVideos,
  format: VideoFormat,
  speakers: readonly SceneSpeaker[],
  voice: Voice | null,
): DuoClip[] | null {
  if (!voice || voice.scenes.length === 0) return null;
  const clips: DuoClip[] = [];
  for (const [scene, timing] of voice.scenes.entries()) {
    if (!(timing.end > timing.start)) return null;
    for (const speaker of speakersOf(speakers[scene] ?? "main")) {
      const video = (speaker === "partner" ? partnerAvatars : avatars)[avatarKey(format, scene)];
      if (!video || video.state !== "done" || !video.completedAt) return null;
      clips.push({ scene, speaker, video, start: timing.start, end: timing.end });
    }
  }
  return clips;
}

/** Horodatage du dernier clip prêt : il identifie le duo monté, comme completedAt pour un seul personnage. */
export const duoCompletedAt = (clips: readonly DuoClip[]) =>
  clips.reduce((latest, { video }) => (video.completedAt && video.completedAt > latest ? video.completedAt : latest), "");

/** Vrai si un clip du duo ne correspond plus à la voix, ou à l'apparence de son propre locuteur. */
export const isDuoStale = (
  clips: readonly DuoClip[],
  voice: Voice | null,
  appearance: Appearance | null,
  partner: Appearance | null,
  animationPrompt = "",
) =>
  clips.some(({ video, speaker }) =>
    isAvatarStale(video, voice, speaker === "partner" ? partner : appearance, animationPrompt),
  );

/**
 * Chemin privé du MP4 : `9:16` devient `avatar-9x16.mp4`, et le clip d'une réplique `avatar-9x16-scene-02.mp4`.
 * Une réplique n'a qu'un locuteur, sauf dite à deux voix : le second clip prend alors le suffixe `-duo`.
 */
export const avatarStoragePath = (projectId: string, format: VideoFormat, scene?: number | null, unison = false) =>
  `projects/${projectId}/avatar-${format.replace(":", "x")}${scene == null ? "" : `-scene-${sceneNumber(scene)}`}${
    unison ? "-duo" : ""
  }.mp4`;

/** Chemin du MP4 d'un clip déjà enregistré. */
export const videoStoragePath = (projectId: string, video: AvatarVideo) =>
  avatarStoragePath(projectId, video.format, video.scene, video.unison === true);

/** Vrai si une vidéo est en cours chez fal (hors travail bloqué) : la voix et le projet ne doivent pas changer pendant ce temps. */
export const hasActiveAvatar = (avatars: AvatarVideos, now = Date.now()) =>
  Object.values(avatars).some((video) => isAvatarPending(video) && !isAvatarStalled(video, now));

/**
 * Même chose pour les deux personnages d'un projet : un duo a deux séries de vidéos, et l'une comme
 * l'autre interdit de toucher à la voix ou au projet tant qu'elle tourne.
 */
export const hasActiveProjectAvatar = (
  project: { avatars: AvatarVideos; partnerAvatars: AvatarVideos },
  now = Date.now(),
) => hasActiveAvatar(project.avatars, now) || hasActiveAvatar(project.partnerAvatars, now);

export { avatarJustFinished };
