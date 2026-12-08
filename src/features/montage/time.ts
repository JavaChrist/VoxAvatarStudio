export function clock(seconds: number) {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

export function clipTone(type: string): string {
  if (type === "video") return "bg-accent text-black";
  if (type === "image") return "bg-env text-ink";
  if (type === "audio") return "bg-ready text-black";
  if (type === "signature") return "bg-accent-soft text-black";
  return "bg-hover text-ink";
}
