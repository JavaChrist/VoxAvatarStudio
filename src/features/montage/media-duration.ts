import { TIMELINE_FPS, framesOf } from "../projects/timeline.ts";

/** Calage à 30 i/s : on ne tronque pas à la seconde entière. */
export function snapTimelineSeconds(seconds: number): number {
  return framesOf(seconds) / TIMELINE_FPS;
}

export function isUsableDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value !== Infinity;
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
