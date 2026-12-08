type InsertType = "image/png" | "image/jpeg" | "image/webp";
const INSERT_MAX_BYTES = 10 * 1024 * 1024;
const INSERT_SNIFF_BYTES = 16;

function detectInsertType(bytes: Uint8Array): InsertType | null {
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return null;
}

const MUSIC_MAX_BYTES = 20 * 1024 * 1024;
const MUSIC_SNIFF_BYTES = 16;
type MusicType = "audio/mpeg" | "audio/mp4" | "audio/wav";

function detectMusicType(bytes: Uint8Array): MusicType | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 3 && text(0, 3) === "ID3") return "audio/mpeg";
  const [b0 = 0, b1 = 0] = bytes;
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0) return "audio/mpeg";
  if (bytes.length >= 8 && text(4, 8) === "ftyp") return "audio/mp4";
  if (bytes.length >= 12 && text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "audio/wav";
  return null;
}

export const IMPORT_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export type ImportVideoType = (typeof IMPORT_VIDEO_TYPES)[number];
export const IMPORT_AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/wav"] as const;
export type ImportKind = "video" | "image" | "audio";
export type ImportContentType = ImportVideoType | InsertType | MusicType;

export const IMPORT_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const IMPORT_SNIFF_BYTES = 16;
export const IMPORT_NAME_MAX = 80;
export const IMPORT_MAX_FILES = 20;

const ID = /^[A-Za-z0-9]{1,64}$/;

export const IMPORT_EXTENSIONS: Record<ImportContentType, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
};

export interface MontageImport {
  id: string;
  fileName: string;
  contentType: ImportContentType;
  kind: ImportKind;
  sizeBytes: number;
  storagePath: string;
  durationSeconds: number | null;
  uploadedAt: string;
}

export type MontageImports = Record<string, MontageImport>;

export function isImportVideoType(value: unknown): value is ImportVideoType {
  return typeof value === "string" && (IMPORT_VIDEO_TYPES as readonly string[]).includes(value);
}

/** Normalise le type annoncé par le navigateur (alias Windows, codecs). */
export function normalizeAnnouncedType(raw: string): string {
  const value = raw.toLowerCase().split(";")[0]?.trim() ?? "";
  if (value === "audio/mp3" || value === "audio/x-mp3" || value === "audio/x-mpeg") return "audio/mpeg";
  if (value === "image/jpg") return "image/jpeg";
  return value;
}

export function announcedImportKind(contentType: string): ImportKind | null {
  const type = normalizeAnnouncedType(contentType);
  if (isImportVideoType(type)) return "video";
  if (type === "image/png" || type === "image/jpeg" || type === "image/webp") return "image";
  if (type === "audio/mpeg" || type === "audio/mp4" || type === "audio/wav") return "audio";
  return null;
}

/** Type réel d'après les octets, sans se fier au nom de fichier. */
export function sniffImportContent(bytes: Uint8Array): ImportContentType | null {
  return detectInsertType(bytes) ?? detectVideoType(bytes) ?? detectMusicType(bytes);
}

export function maxBytesForKind(kind: ImportKind): number {
  if (kind === "video") return IMPORT_VIDEO_MAX_BYTES;
  if (kind === "image") return INSERT_MAX_BYTES;
  return MUSIC_MAX_BYTES;
}

export function sniffBytesForKind(kind: ImportKind): number {
  if (kind === "image") return INSERT_SNIFF_BYTES;
  if (kind === "audio") return MUSIC_SNIFF_BYTES;
  return IMPORT_SNIFF_BYTES;
}

function ascii(bytes: Uint8Array, from: number, to: number) {
  return String.fromCharCode(...bytes.subarray(from, to));
}

function detectVideoType(bytes: Uint8Array): ImportVideoType | null {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "video/webm";
  }
  if (bytes.length >= 8 && ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, Math.min(12, bytes.length)).toUpperCase();
    if (brand.startsWith("M4A") || brand.startsWith("M4B") || brand.startsWith("M4P")) return null;
    return "video/mp4";
  }
  return null;
}

export function detectImportType(bytes: Uint8Array, announced: string): ImportContentType | null {
  const sniffed = sniffImportContent(bytes);
  if (!sniffed) return null;
  const kind = announcedImportKind(announced);
  if (!kind) return sniffed;
  if (kind === "image") return sniffed.startsWith("image/") ? sniffed : null;
  if (kind === "audio") {
    if (!sniffed.startsWith("audio/")) return null;
    const normalized = normalizeAnnouncedType(announced);
    if (normalized === "audio/mp4" && sniffed !== "audio/mp4") return null;
    return sniffed;
  }
  if (kind === "video") {
    if (sniffed !== "video/mp4" && sniffed !== "video/webm") return null;
    const normalized = normalizeAnnouncedType(announced);
    if (normalized === "video/webm" && sniffed !== "video/webm") return null;
    if (normalized === "video/mp4" && sniffed !== "video/mp4") return null;
    return sniffed;
  }
  return null;
}

export function importStoragePath(projectId: string, importId: string, contentType: ImportContentType): string {
  return `projects/${projectId}/imports/${importId}.${IMPORT_EXTENSIONS[contentType]}`;
}

export function isOwnedImportPath(projectId: string, path: string): boolean {
  return path.startsWith(`projects/${projectId}/imports/`) && !path.includes("..");
}

export function clipTypeForImportKind(kind: ImportKind): "video" | "image" | "audio" {
  return kind;
}

export function sanitizeImportName(raw: unknown): string {
  const value = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  return value.slice(0, IMPORT_NAME_MAX) || "Média importé";
}

export function parseImportId(raw: unknown): string | null {
  return typeof raw === "string" && ID.test(raw) ? raw : null;
}

export const IMPORT_ERROR_LABELS: Record<string, string> = {
  unauthorized: "Session expirée. Reconnecte-toi.",
  not_found: "Ce montage est introuvable.",
  not_montage: "Les imports se font depuis un montage.",
  invalid_input: "Fichier refusé.",
  file_invalid: "Ce type de fichier n'est pas accepté. Utilise MP4, WebM, PNG, JPG, WebP, MP3, WAV ou M4A.",
  file_too_large: "Fichier trop lourd. 100 Mo pour une vidéo, 10 Mo pour une image, 20 Mo pour un audio.",
  upload_failed: "Le stockage a refusé l'envoi (réponse HTTP). Réessaie.",
  upload_blocked: "L'envoi vers le stockage a été interrompu. Vérifie ta connexion et réessaie.",
  upload_missing: "Le fichier n'est pas arrivé dans la zone d'attente. Réessaie l'import.",
  finalize_failed: "La déclaration du fichier a échoué. Réessaie.",
  network: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie.",
  server_error: "Import impossible pour le moment.",
};
