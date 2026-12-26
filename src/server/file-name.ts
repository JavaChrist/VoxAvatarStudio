// Nom des MP4 enregistrés depuis l'app : celui du projet, pour les retrouver sur l'appareil.
import type { CompositionFormat } from "@/features/projects/timeline";

/** Caractères refusés dans un nom de fichier (Windows, macOS, Android), contrôles et demi-codets isolés. */
const FORBIDDEN = /[<>:"/\\|?*\p{Cc}\p{Surrogate}]/gu;
const MAX_TOPIC = 80;

/** `Nom du projet-9x16.mp4`, ou `Nom du projet-9x16-chris.mp4` pour la vidéo de Chris seul. `webm` pour l'export transparent. */
export function videoFileName(topic: string, format: CompositionFormat | string, suffix?: string, extension = "mp4"): string {
  return `${[cleanTopic(topic), format.replace(":", "x"), suffix].filter(Boolean).join("-")}.${extension}`;
}

/** `Nom du projet.srt` : les sous-titres valent pour tous les formats de la vidéo. */
export const subtitleFileName = (topic: string, extension: string) => `${cleanTopic(topic)}.${extension}`;

function cleanTopic(topic: string): string {
  const cleaned = topic.replace(FORBIDDEN, " ").replace(/\s+/g, " ").trim();
  // Coupé entre deux caractères entiers, sans point ni espace à un bout (Windows les refuse).
  const short = Array.from(cleaned).slice(0, MAX_TOPIC).join("").replace(/^[. ]+|[. ]+$/g, "");
  return short || "voxavatar";
}

/** En-tête Content-Disposition : nom accentué pour les navigateurs actuels, repli sans accents pour les autres. */
export function contentDisposition(type: "inline" | "attachment", name: string): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\x20-\x7e]|["\\]/g, "_");
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
