/** decor : bibliothèque ou dégradé. solid : couleur unie. transparent : WebM sans montage. */
export type BackdropMode = "decor" | "solid" | "transparent";

/** Noir par défaut d'une couleur unie. Les projets déjà rendus sans ce champ gardent le dégradé. */
export const SOLID_BACKDROP_DEFAULT = "#000000";

/** `#RRGGBB` uniquement. Null si le code est incomplet ou d'une autre forme. */
export function solidHex(value: string): string | null {
  const hex = value.trim();
  return /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toLowerCase() : null;
}

/**
 * Fichier final. Transparent : WebM VP9. Tout le reste, y compris un rendu d'avant ce champ : MP4.
 */
export function renderOutputPath(projectId: string, format: "9:16" | "4:5" | "1:1", backdrop?: BackdropMode | null): string {
  const base = `projects/${projectId}/render-${format.replace(":", "x")}`;
  return backdrop === "transparent" ? `${base}.webm` : `${base}.mp4`;
}

/** Nouveau rendu : un fichier par identifiant, pour ne pas écraser le précédent. */
export function renderArchivePath(projectId: string, renderId: string, backdrop?: BackdropMode | null): string {
  const ext = backdrop === "transparent" ? "webm" : "mp4";
  return `projects/${projectId}/renders/${renderId}.${ext}`;
}

/** Vrai seulement pour le MP4 ou le WebM de ce projet. Jamais l'avatar, la voix, ni un autre préfixe. */
export function isRenderFilePath(projectId: string, path: string): boolean {
  const legacy = /^projects\/([A-Za-z0-9]{1,64})\/render-(9x16|4x5|1x1)\.(mp4|webm)$/;
  const archived = /^projects\/([A-Za-z0-9]{1,64})\/renders\/([A-Za-z0-9_-]{8,64})\.(mp4|webm)$/;
  const legacyMatch = legacy.exec(path);
  if (legacyMatch) return legacyMatch[1] === projectId;
  const archivedMatch = archived.exec(path);
  return archivedMatch !== null && archivedMatch[1] === projectId;
}

/** Absent sur un projet ancien : titre et sous-titres restent affichés. */
export function montageLayers(input: { showTitle?: boolean | null; showCaptions?: boolean | null; backdrop?: BackdropMode | null }): { showTitle: boolean; showCaptions: boolean } {
  if (input.backdrop === "transparent") return { showTitle: false, showCaptions: false };
  return { showTitle: input.showTitle !== false, showCaptions: input.showCaptions !== false };
}

export interface StoredRender {
  renderId: string;
  format: "9:16" | "4:5" | "1:1";
  submittedAt: string;
  backdrop?: BackdropMode | null;
  solidColor?: string | null;
  backgroundName?: string | null;
  storagePath?: string | null;
}

/** Bibliothèque affichée : les rendus nouveaux, plus les fiches d'avant qui ne sont pas déjà dedans. */
export function collectRenders<T extends StoredRender>(input: {
  renders?: Record<string, T> | null;
  transparentRenders?: Record<string, T> | null;
  renderLibrary?: Record<string, T> | null;
}): T[] {
  const library = Object.values(input.renderLibrary ?? {});
  const ids = new Set(library.map((render) => render.renderId));
  const legacy = [...Object.values(input.renders ?? {}), ...Object.values(input.transparentRenders ?? {})].filter(
    (render) => render?.renderId && !ids.has(render.renderId),
  );
  return [...library, ...legacy].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

export function renderBackdropLabel(render: Pick<StoredRender, "backdrop" | "solidColor" | "backgroundName">): string {
  if (render.backdrop === "transparent") return "Transparent";
  if (render.backdrop === "solid") return render.solidColor ?? "Couleur unie";
  if (render.backgroundName) return render.backgroundName;
  return "Dégradé";
}

export function renderContainerLabel(path: string | null | undefined): "MP4" | "WebM" {
  return path?.endsWith(".webm") ? "WebM" : "MP4";
}

/** Le WebM transparent n'occupe pas le chemin du MP4. */
export function renderContentType(path: string): "video/webm" | "video/mp4" {
  return path.endsWith(".webm") ? "video/webm" : "video/mp4";
}
