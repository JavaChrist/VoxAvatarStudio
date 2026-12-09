/** Affichage à deux décimales. La précision interne reste en images (30 fps). */
export function displaySeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0.00";
  return (Math.round(seconds * 100) / 100).toFixed(2);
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
