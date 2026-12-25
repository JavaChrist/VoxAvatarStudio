// Rendu final d'un format (détourage + montage Remotion), exécuté sur GitHub Actions.
// Partagé entre le serveur et le navigateur : aucun secret ici.
import { renderOutputPath, type BackdropMode } from "./backdrop";
import type { VideoFormat } from "./schema";
import type { CompositionFormat } from "./timeline";
import type { Appearance } from "./appearance";
import { duoCompletedAt, isAvatarStale, isDuoStale, type AvatarVideo, type DuoClip } from "./video";
import type { Voice } from "./voice";

/**
 * Au-delà, un rendu resté « en cours » est considéré comme bloqué : le workflow s'arrête de lui-même
 * après 30 min (timeout-minutes), plus l'attente d'un runner. Il peut alors être relancé.
 */
export const RENDER_STALL_AFTER_MS = 50 * 60 * 1000;

/** Durée observée au test local du 2026-11-23 : environ 2 min pour 35 s de vidéo. Sert seulement à l'affichage. */
export const RENDER_ESTIMATED_MINUTES = 5;

export { estimateExportCostUsd, RENDER_EXPORT_COST_USD } from "./pricing.ts";

/** Identifiant de rendu accepté par le workflow (même motif que .github/workflows/render.yml). */
export const isValidRenderId = (id: string) => /^[A-Za-z0-9_-]{8,64}$/.test(id);

/** queued : workflow demandé ; running : runner au travail ; done : MP4 dans Storage ; failed : échec du workflow. */
export type RenderState = "queued" | "running" | "done" | "failed";

export type { BackdropMode };
export { SOLID_BACKDROP_DEFAULT, collectRenders, isRenderFilePath, montageLayers, renderArchivePath, renderBackdropLabel, renderContainerLabel, renderContentType, renderOutputPath, solidHex } from "./backdrop";

/** Métadonnées enregistrées sur le projet. Le MP4 reste privé dans Storage. */
export interface ProjectRender {
  format: CompositionFormat;
  state: RenderState;
  /** Seule donnée transmise au workflow public ; le détail du travail est dans render-jobs/{renderId}.json. */
  renderId: string;
  /** Exécution GitHub Actions correspondante, si l'API l'a renvoyée. */
  runId: number | null;
  /** Date de fin de la vidéo de Chris utilisée : si elle est régénérée, le rendu est périmé. */
  avatarCompletedAt: string;
  submittedAt: string;
  completedAt: string | null;
  /** Chemin du MP4 dans le bucket ; servi au navigateur uniquement par URL signée temporaire. */
  storagePath: string | null;
  sizeBytes: number | null;
  renderSeconds: number | null;
  /** Durée de la vidéo, en secondes. Absente sur un rendu d'avant la bibliothèque. */
  durationSeconds?: number | null;
  /** Message d'erreur lisible, sans détail technique sensible. */
  error: string | null;
  /**
   * Signature de fin choisie au lancement (copiée dans le fichier de travail), null : aucune.
   * Absent sur les rendus lancés avant l'ajout des signatures.
   */
  signatureId?: string | null;
  /** Nom de la signature au moment du lancement, pour l'affichage. */
  signatureName?: string | null;
  /** Vrai si les réglages propres à la vidéo (accroche, QR code, logo) ont été posés sur la signature. */
  signatureCustomized?: boolean;
  /** Fond choisi au lancement (image copiée dans le fichier de travail), null : dégradé par défaut. Absent avant l'ajout des fonds. */
  backgroundId?: string | null;
  /** Nom du fond au moment du lancement, pour l'affichage. */
  backgroundName?: string | null;
  /**
   * decor : bibliothèque ou dégradé. solid : couleur unie. transparent : WebM sans montage.
   * Absent : rendu d'avant ce choix, MP4 avec dégradé ou image selon backgroundId.
   */
  backdrop?: BackdropMode | null;
  /** Couleur unie `#rrggbb`. Absent ou null en dehors de ce mode. */
  solidColor?: string | null;
  /** Absent : le titre a été incrusté. Un fichier déjà produit n'est pas réécrit. */
  showTitle?: boolean | null;
  /** Absent : les sous-titres ont été incrustés. Un fichier déjà produit n'est pas réécrit. */
  showCaptions?: boolean | null;
  /** Musique choisie au lancement (piste copiée dans le fichier de travail), null : aucune. Absent avant l'ajout des musiques. */
  musicId?: string | null;
  /** Nom de la musique au moment du lancement, pour l'affichage. */
  musicName?: string | null;
  /** Volume de la musique sous la voix, en pourcentage. */
  musicVolume?: number | null;
}

/** Un rendu par format déjà lancé. */
export type ProjectRenders = Partial<Record<VideoFormat, ProjectRender>>;

export const isRenderPending = (render: ProjectRender) => render.state === "queued" || render.state === "running";

export const isRenderStalled = (render: ProjectRender, now = Date.now()) =>
  isRenderPending(render) && now - Date.parse(render.submittedAt) > RENDER_STALL_AFTER_MS;

/** Vrai si le rendu ne correspond plus à la vidéo de Chris (ou à la voix) actuelle du format. */
export const isRenderStale = (render: ProjectRender, avatar: AvatarVideo | undefined, voice: Voice | null, appearance: Appearance | null, animationPrompt = "") =>
  !avatar || avatar.state !== "done" || avatar.completedAt !== render.avatarCompletedAt || isAvatarStale(avatar, voice, appearance, animationPrompt);

/**
 * Vrai si le rendu d'un duo ne correspond plus aux clips des répliques (ou à la voix) actuels.
 * `clips` vient de duoClips : null dès qu'une réplique n'a pas son clip.
 */
export const isDuoRenderStale = (
  render: ProjectRender,
  clips: readonly DuoClip[] | null,
  voice: Voice | null,
  appearance: Appearance | null,
  partner: Appearance | null,
  animationPrompt = "",
) =>
  !clips ||
  clips.length === 0 ||
  duoCompletedAt(clips) !== render.avatarCompletedAt ||
  isDuoStale(clips, voice, appearance, partner, animationPrompt);

/** Chemin privé du MP4 final : `9:16` devient `render-9x16.mp4` (même règle que remotion/scripts/render-job.mjs). */
export const renderStoragePath = (projectId: string, format: VideoFormat) => renderOutputPath(projectId, format);

/** Vrai si un rendu tourne (hors rendu bloqué) : il écrit encore dans les fichiers du projet. */
export const hasActiveRender = (renders: ProjectRenders, now = Date.now()) =>
  Object.values(renders).some((render) => isRenderPending(render) && !isRenderStalled(render, now));

export const hasActiveRenderList = (renders: readonly ProjectRender[], now = Date.now()) =>
  renders.some((render) => isRenderPending(render) && !isRenderStalled(render, now));

/** Suivi à relancer : rendus en cours, ou échec « sans résultat » si le MP4 a quand même été écrit. */
export const needsRenderRefresh = (render: ProjectRender) =>
  isRenderPending(render) ||
  (render.state === "failed" && typeof render.error === "string" && render.error.includes("sans résultat"));

/** Signature utilisée par le dernier rendu lancé : choix proposé par défaut au prochain montage. */
export const lastSignatureId = (renders: ProjectRenders): string | null =>
  Object.values(renders)
    .filter((render) => render.signatureId !== undefined)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0]?.signatureId ?? null;

/** Fond utilisé par le dernier rendu lancé : choix proposé par défaut au prochain montage. */
export const lastBackgroundId = (renders: ProjectRenders): string | null =>
  Object.values(renders)
    .filter((render) => render.backgroundId !== undefined)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0]?.backgroundId ?? null;

/** Musique et volume du dernier rendu lancé : choix proposé par défaut au prochain montage. */
export const lastMusic = (renders: ProjectRenders): { id: string | null; volume: number | null } => {
  const last = Object.values(renders)
    .filter((render) => render.musicId !== undefined)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0];
  return { id: last?.musicId ?? null, volume: last?.musicVolume ?? null };
};
