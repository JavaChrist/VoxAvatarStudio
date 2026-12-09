/** Disposition des trois colonnes du Studio : bibliothèque / aperçu / propriétés. */

export const LAYOUT_KEY = "montage.studioLayout.v1";
export const LIBRARY_RATIO = 0.2;
export const INSPECTOR_RATIO = 0.2;
export const MIN_PREVIEW_RATIO = 0.4;
export const MIN_SIDE_PX = 180;
export const COLLAPSED_PX = 36;
export const SPLITTER_PX = 6;

export interface StudioLayout {
  libraryRatio: number;
  inspectorRatio: number;
  libraryOpen: boolean;
  inspectorOpen: boolean;
}

export const DEFAULT_LAYOUT: StudioLayout = {
  libraryRatio: LIBRARY_RATIO,
  inspectorRatio: INSPECTOR_RATIO,
  libraryOpen: true,
  inspectorOpen: true,
};

export function clampRatio(value: number, total: number): number {
  const min = total > 0 ? MIN_SIDE_PX / total : LIBRARY_RATIO;
  const max = 0.35;
  if (!Number.isFinite(value)) return LIBRARY_RATIO;
  return Math.min(max, Math.max(min, value));
}

export function readStudioLayout(): StudioLayout {
  if (typeof window === "undefined") return DEFAULT_LAYOUT;
  try {
    const raw = window.localStorage.getItem(LAYOUT_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<StudioLayout>;
    return {
      libraryRatio: typeof parsed.libraryRatio === "number" ? parsed.libraryRatio : LIBRARY_RATIO,
      inspectorRatio: typeof parsed.inspectorRatio === "number" ? parsed.inspectorRatio : INSPECTOR_RATIO,
      libraryOpen: parsed.libraryOpen !== false,
      inspectorOpen: parsed.inspectorOpen !== false,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function writeStudioLayout(layout: StudioLayout): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
}

export function layoutPixels(layout: StudioLayout, total: number): { libraryPx: number; inspectorPx: number } {
  if (total <= 0) {
    return {
      libraryPx: layout.libraryOpen ? MIN_SIDE_PX : COLLAPSED_PX,
      inspectorPx: layout.inspectorOpen ? MIN_SIDE_PX : COLLAPSED_PX,
    };
  }
  const splitters = (layout.libraryOpen ? SPLITTER_PX : 0) + (layout.inspectorOpen ? SPLITTER_PX : 0);
  let libraryPx = layout.libraryOpen ? Math.max(MIN_SIDE_PX, total * layout.libraryRatio) : COLLAPSED_PX;
  let inspectorPx = layout.inspectorOpen ? Math.max(MIN_SIDE_PX, total * layout.inspectorRatio) : COLLAPSED_PX;
  const minPreview = total * MIN_PREVIEW_RATIO;
  const available = total - splitters - minPreview;
  const openSides = (layout.libraryOpen ? libraryPx : COLLAPSED_PX) + (layout.inspectorOpen ? inspectorPx : COLLAPSED_PX);
  if (openSides > available && available > 0) {
    const collapsed = (layout.libraryOpen ? 0 : COLLAPSED_PX) + (layout.inspectorOpen ? 0 : COLLAPSED_PX);
    const openBudget = Math.max(0, available - collapsed);
    const openWeight = (layout.libraryOpen ? libraryPx : 0) + (layout.inspectorOpen ? inspectorPx : 0);
    const scale = openWeight > 0 ? openBudget / openWeight : 1;
    if (layout.libraryOpen) libraryPx = Math.max(MIN_SIDE_PX, libraryPx * scale);
    if (layout.inspectorOpen) inspectorPx = Math.max(MIN_SIDE_PX, inspectorPx * scale);
  }
  return { libraryPx: Math.round(libraryPx), inspectorPx: Math.round(inspectorPx) };
}

export function applySplitter(layout: StudioLayout, axis: "library" | "inspector", deltaX: number, total: number): StudioLayout {
  if (total <= 0) return layout;
  const { libraryPx, inspectorPx } = layoutPixels(layout, total);
  if (axis === "library" && layout.libraryOpen) {
    return { ...layout, libraryRatio: clampRatio((libraryPx + deltaX) / total, total) };
  }
  if (axis === "inspector" && layout.inspectorOpen) {
    return { ...layout, inspectorRatio: clampRatio((inspectorPx - deltaX) / total, total) };
  }
  return layout;
}
