/** Métriques visuelles Short (remotion/src/Short.tsx FORMATS), y compris 16:9. */
export const COMPOSITION_TYPE_METRICS: Record<"9:16" | "4:5" | "1:1" | "16:9", { titleSize: number; captionSize: number; captionTop: number }> = {
  "9:16": { titleSize: 68, captionSize: 76, captionTop: 0.64 },
  "4:5": { titleSize: 58, captionSize: 64, captionTop: 0.66 },
  "1:1": { titleSize: 52, captionSize: 58, captionTop: 0.7 },
  "16:9": { titleSize: 56, captionSize: 48, captionTop: 0.78 },
};

/** Placement d'un média dans la composition (pourcentages). Absent : centré, échelle 100, sans recadrage. */
export const CLIP_POS_MIN = 0;
export const CLIP_POS_MAX = 100;
export const CLIP_SCALE_MIN = 10;
export const CLIP_SCALE_MAX = 400;
export const CLIP_CROP_MIN = 0;
export const CLIP_CROP_MAX = 45;

export interface ClipCrop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ClipLayout {
  x: number;
  y: number;
  scale: number;
  crop: ClipCrop;
}

export const DEFAULT_CLIP_LAYOUT: ClipLayout = {
  x: 50,
  y: 50,
  scale: 100,
  crop: { left: 0, right: 0, top: 0, bottom: 0 },
};

export function isDefaultClipLayout(layout: ClipLayout | undefined): boolean {
  if (!layout) return true;
  return (
    layout.x === DEFAULT_CLIP_LAYOUT.x &&
    layout.y === DEFAULT_CLIP_LAYOUT.y &&
    layout.scale === DEFAULT_CLIP_LAYOUT.scale &&
    layout.crop.left === 0 &&
    layout.crop.right === 0 &&
    layout.crop.top === 0 &&
    layout.crop.bottom === 0
  );
}

function intIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

export function readClipLayout(value: unknown, issues: string[], label: string): ClipLayout | undefined {
  if (value === undefined) return undefined;
  const data = typeof value === "object" && value && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!data) {
    issues.push(`${label} : placement refusé`);
    return undefined;
  }
  const x = data.x === undefined ? DEFAULT_CLIP_LAYOUT.x : intIn(data.x, CLIP_POS_MIN, CLIP_POS_MAX);
  const y = data.y === undefined ? DEFAULT_CLIP_LAYOUT.y : intIn(data.y, CLIP_POS_MIN, CLIP_POS_MAX);
  const scale = data.scale === undefined ? DEFAULT_CLIP_LAYOUT.scale : intIn(data.scale, CLIP_SCALE_MIN, CLIP_SCALE_MAX);
  const cropRaw = data.crop && typeof data.crop === "object" && !Array.isArray(data.crop) ? (data.crop as Record<string, unknown>) : {};
  const left = cropRaw.left === undefined ? 0 : intIn(cropRaw.left, CLIP_CROP_MIN, CLIP_CROP_MAX);
  const right = cropRaw.right === undefined ? 0 : intIn(cropRaw.right, CLIP_CROP_MIN, CLIP_CROP_MAX);
  const top = cropRaw.top === undefined ? 0 : intIn(cropRaw.top, CLIP_CROP_MIN, CLIP_CROP_MAX);
  const bottom = cropRaw.bottom === undefined ? 0 : intIn(cropRaw.bottom, CLIP_CROP_MIN, CLIP_CROP_MAX);
  if (x === null || y === null || scale === null || left === null || right === null || top === null || bottom === null) {
    issues.push(`${label} : placement hors bornes`);
    return undefined;
  }
  if (left + right >= 90 || top + bottom >= 90) {
    issues.push(`${label} : recadrage trop large`);
    return undefined;
  }
  return { x, y, scale, crop: { left, right, top, bottom } };
}

export function remotionCrop(crop: ClipCrop): { left: number; right: number; top: number; bottom: number } {
  return { left: crop.left / 100, right: crop.right / 100, top: crop.top / 100, bottom: crop.bottom / 100 };
}

/** Boîte CSS : centre (x, y) %, échelle proportionnelle, recadrage par inset. */
export function clipBoxStyle(layout: ClipLayout | undefined): {
  position: "absolute";
  left: string;
  top: string;
  width: string;
  height: string;
  transform: string;
  overflow: "hidden";
} {
  const next = layout ?? DEFAULT_CLIP_LAYOUT;
  const insetX = next.crop.left + next.crop.right;
  const insetY = next.crop.top + next.crop.bottom;
  return {
    position: "absolute",
    left: `${next.x}%`,
    top: `${next.y}%`,
    width: `${next.scale}%`,
    height: `${next.scale}%`,
    transform: `translate(-50%, -50%)`,
    overflow: "hidden",
    ...(insetX || insetY
      ? {}
      : {}),
  };
}

export function clipMediaObjectPosition(crop: ClipCrop): string {
  const x = 50 + (crop.left - crop.right) / 2;
  const y = 50 + (crop.top - crop.bottom) / 2;
  return `${x}% ${y}%`;
}
