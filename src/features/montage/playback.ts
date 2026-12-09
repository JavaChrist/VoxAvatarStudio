import { itemSpan, framesOf, type TimelineItem } from "../projects/timeline.ts";

export function itemsAtSeconds(items: readonly TimelineItem[], seconds: number): TimelineItem[] {
  const frame = framesOf(seconds);
  return items.filter((item) => {
    const span = itemSpan(item);
    return frame >= span.start && frame < span.end;
  });
}

/** Temps dans le fichier source (extrait compris), en secondes. */
export function sourceTime(item: TimelineItem, seconds: number): number {
  const local = Math.max(0, seconds - item.start);
  return (item.trim?.start ?? 0) + local;
}

/**
 * L'avatar Kling embarque déjà la voix. Si une piste audio du même projet est active,
 * on coupe le son de la vidéo pour ne pas doubler.
 */
export function muteBakedVoice(item: TimelineItem, active: readonly TimelineItem[]): boolean {
  if (item.type !== "video" || !item.media?.projectId) return false;
  const path = item.media.storagePath;
  if (!path.includes("/avatar-")) return false;
  return active.some(
    (other) => other.type === "audio" && other.media?.projectId === item.media?.projectId && other.id !== item.id,
  );
}

export function volumeRatio(volume: number): number {
  return Math.min(1, Math.max(0, volume / 100));
}

/** Position horizontale unique : même formule pour clips, graduations et tête de lecture. */
export function playheadX(seconds: number, pixelsPerSecond: number): number {
  return Math.max(0, seconds) * pixelsPerSecond;
}

/** Fin de lecture : on s'arrête et on revient à 00:00, sans relancer. */
export function rewindWhenFinished(playhead: number, duration: number): boolean {
  return duration > 0 && playhead >= duration;
}

/** Studio : le bed historique ne joue que s'il n'existe aucun bloc musical positionné. */
export function usesLegacySoundtrack(items: readonly TimelineItem[]): boolean {
  return !items.some((item) => item.type === "music");
}
