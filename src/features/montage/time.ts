/** Affichage à deux décimales. La précision interne reste en images (30 fps). */
export function displaySeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0.00";
  return (Math.round(seconds * 100) / 100).toFixed(2);
}

/** Durée tapée à la main : « 12,5 », « 12.5 s » ou « 1:05 ». null si le texte n'est pas une durée. */
export function parseSeconds(text: string): number | null {
  const match = /^(?:(\d+):(?=[0-5]?\d(?:[.,]|$)))?(\d+(?:[.,]\d*)?|[.,]\d+)$/.exec(text.trim().replace(/\s*s$/i, ""));
  if (!match) return null;
  return Number(match[1] ?? 0) * 60 + Number(match[2]!.replace(",", "."));
}

/** Pourcentage entier tapé à la main, ramené entre 0 et 100. */
export function parsePercent(text: string): number | null {
  const value = parseSeconds(text.replace(/\s*%\s*$/, ""));
  return value === null ? null : Math.min(100, Math.round(value));
}

export function clock(seconds: number) {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${String(m).padStart(2, "0")}:${displaySeconds(s).padStart(5, "0")}`;
}

export function clipTone(type: string): string {
  if (type === "video") return "bg-accent text-black";
  if (type === "image") return "bg-env text-ink";
  if (type === "audio") return "bg-ready text-black";
  if (type === "signature") return "bg-accent-soft text-black";
  return "bg-hover text-ink";
}
