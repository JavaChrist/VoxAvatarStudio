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

/** Absent sur un projet ancien : titre et sous-titres restent affichés. */
export function montageLayers(input: { showTitle?: boolean | null; showCaptions?: boolean | null; backdrop?: BackdropMode | null }): { showTitle: boolean; showCaptions: boolean } {
  if (input.backdrop === "transparent") return { showTitle: false, showCaptions: false };
  return { showTitle: input.showTitle !== false, showCaptions: input.showCaptions !== false };
}

/** Le WebM transparent n'occupe pas le chemin du MP4. */
export function renderContentType(path: string): "video/webm" | "video/mp4" {
  return path.endsWith(".webm") ? "video/webm" : "video/mp4";
}
