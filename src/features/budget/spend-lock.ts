import { AVATAR_STALL_AFTER_MS } from "../projects/video.ts";
import type { HoldState } from "./types.ts";

/** Une route payante est coupée par Vercel au bout de 5 min : passé ce délai, plus personne ne tient la réservation. */
export const IMMEDIATE_LOCK_MAX_MS = 15 * 60 * 1000;

/** Âge maximal d'une réservation encore ouverte. Un clip Kling rend la main tout de suite, mais tourne longtemps chez fal. */
export const lockMaxAgeMs = (operation: string) =>
  operation.startsWith("generate_avatar_video") ? AVATAR_STALL_AFTER_MS : IMMEDIATE_LOCK_MAX_MS;

/**
 * free : la réservation qui tenait le verrou est close ou introuvable, le verrou est un reste à reprendre.
 * expired : elle est encore ouverte, mais plus rien ne peut la solder. À passer en incertain, puis à reprendre.
 * held : une opération est vraiment en cours.
 */
export type LockVerdict = "free" | "expired" | "held";

export function lockVerdict(
  operation: string,
  hold: { state: HoldState; updatedAtMs: number } | null,
  now = Date.now(),
): LockVerdict {
  if (!hold || hold.state !== "reserved") return "free";
  return now - hold.updatedAtMs > lockMaxAgeMs(operation) ? "expired" : "held";
}
