/** Vrai si un clip vient de passer à « terminé ». Le statut du projet peut, lui, être resté « Vidéo prête ». */
export function avatarJustFinished(
  previous: Record<string, { state?: string } | undefined>,
  next: Record<string, { state?: string } | undefined>,
): boolean {
  return Object.entries(next).some(([key, video]) => video?.state === "done" && previous[key]?.state !== "done");
}
