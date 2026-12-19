import { TIMELINE_FPS, framesOf } from "../projects/timeline.ts";

/** Calage à 30 i/s : on ne tronque pas à la seconde entière. Positions : arrondi à l'image. */
export function snapTimelineSeconds(seconds: number): number {
  return framesOf(seconds) / TIMELINE_FPS;
}

export function isUsableDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value !== Infinity;
}

/** Images entièrement contenues dans la source (plancher). 0 si plus courte qu'une image. */
export function sourceFrameCount(sourceSeconds: number): number {
  if (!isUsableDuration(sourceSeconds)) return 0;
  return Math.floor(sourceSeconds * TIMELINE_FPS + 1e-9);
}

/**
 * Durée de clip calée à 30 i/s, jamais plus longue que la source.
 * Absente si le fichier ne couvre pas une image.
 */
export function clipSecondsWithinSource(sourceSeconds: number): number | null {
  const frames = sourceFrameCount(sourceSeconds);
  if (frames < 1) return null;
  return frames / TIMELINE_FPS;
}

export function clipExceedsSource(clipSeconds: number, sourceSeconds: number): boolean {
  return framesOf(clipSeconds) > sourceFrameCount(sourceSeconds);
}

export async function probeMediaDuration(url: string, kind: "video" | "audio"): Promise<number | null> {
  return new Promise((resolve) => {
    const node = document.createElement(kind);
    node.preload = "metadata";
    const finish = (value: number | null) => {
      window.clearTimeout(timer);
      node.removeAttribute("src");
      node.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 8000);
    node.onloadedmetadata = () => finish(isUsableDuration(node.duration) ? node.duration : null);
    node.onerror = () => finish(null);
    node.src = url;
  });
}
