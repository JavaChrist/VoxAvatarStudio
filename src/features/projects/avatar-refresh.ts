/** Vrai si un format vient de passer à « terminé ». Le statut du projet peut, lui, être resté « Vidéo prête ». */
export function avatarJustFinished(
  previous: Partial<Record<string, { state?: string } | undefined>>,
  next: Partial<Record<string, { format: string; state: string } | undefined>>,
): boolean {
  return Object.values(next).some((video) => video?.state === "done" && previous[video.format]?.state !== "done");
}
