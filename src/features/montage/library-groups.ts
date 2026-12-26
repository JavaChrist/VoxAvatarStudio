import type { MediaCategory, MediaLibraryItem } from "../projects/media.ts";

export const PROJECT_BUCKETS = [
  { id: "avatars", label: "Vidéos originales" },
  { id: "audio", label: "Voix" },
  { id: "images", label: "Images" },
  { id: "renders", label: "Rendus finaux" },
] as const;

export type ProjectBucketId = (typeof PROJECT_BUCKETS)[number]["id"];

export type LibraryFolder =
  | {
      kind: "renders";
      id: "finished";
      name: "Mes vidéos terminées";
      items: MediaLibraryItem[];
      count: number;
    }
  | {
      kind: "imports";
      id: "imports";
      name: "Médias importés";
      items: MediaLibraryItem[];
      count: number;
    }
  | {
      kind: "project";
      id: string;
      name: string;
      current: boolean;
      archived: boolean;
      buckets: Record<ProjectBucketId, MediaLibraryItem[]>;
      count: number;
    }
  | {
      kind: "assets";
      id: "backgrounds" | "music" | "signatures";
      name: string;
      items: MediaLibraryItem[];
      count: number;
    };

export function projectBucket(category: MediaCategory): ProjectBucketId | null {
  if (category === "avatar") return "avatars";
  if (category === "voice") return "audio";
  if (category === "insert" || category === "override_logo") return "images";
  if (category === "render") return "renders";
  return null;
}

/** Recherche sans tenir compte de la casse ni des accents. */
const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function filterLibraryItems(
  items: readonly MediaLibraryItem[],
  options: { query: string; category: "all" | MediaCategory; origin: "all" | "current" | "others"; currentProjectId: string },
): MediaLibraryItem[] {
  const words = searchable(options.query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (options.category !== "all" && item.category !== options.category) return false;
    if (options.origin === "current" && item.sourceProjectId !== options.currentProjectId) return false;
    if (options.origin === "others" && (!item.sourceProjectId || item.sourceProjectId === options.currentProjectId)) return false;
    const hay = searchable(`${item.label} ${item.sourceProjectTopic ?? ""}`);
    return words.every((word) => hay.includes(word));
  });
}

export function groupMediaLibrary(items: readonly MediaLibraryItem[], currentProjectId: string): LibraryFolder[] {
  const projects = new Map<string, Extract<LibraryFolder, { kind: "project" }>>();
  const finished: MediaLibraryItem[] = [];
  const imported: MediaLibraryItem[] = [];
  const backgrounds: MediaLibraryItem[] = [];
  const music: MediaLibraryItem[] = [];
  const signatures: MediaLibraryItem[] = [];

  for (const item of items) {
    if (item.category === "background") {
      backgrounds.push(item);
      continue;
    }
    if (item.category === "music") {
      music.push(item);
      continue;
    }
    if (item.category === "signature") {
      signatures.push(item);
      continue;
    }
    if (item.category === "import") {
      imported.push(item);
      continue;
    }
    if (item.category === "render") {
      finished.push(item);
    }
    const bucket = projectBucket(item.category);
    if (!bucket) continue;
    const projectId = item.sourceProjectId ?? "inconnu";
    let folder = projects.get(projectId);
    if (!folder) {
      folder = {
        kind: "project",
        id: projectId,
        name: item.sourceProjectTopic ?? "Projet",
        current: projectId === currentProjectId,
        archived: item.archived === true,
        buckets: { avatars: [], audio: [], images: [], renders: [] },
        count: 0,
      };
      projects.set(projectId, folder);
    }
    if (item.sourceProjectTopic) folder.name = item.sourceProjectTopic;
    if (item.archived) folder.archived = true;
    folder.buckets[bucket].push(item);
    folder.count += 1;
  }

  const ordered = [...projects.values()].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return a.name.localeCompare(b.name, "fr");
  });

  const folders: LibraryFolder[] = [];
  if (finished.length) folders.push({ kind: "renders", id: "finished", name: "Mes vidéos terminées", items: finished, count: finished.length });
  if (ordered.length) folders.push(...ordered);
  if (imported.length) folders.push({ kind: "imports", id: "imports", name: "Médias importés", items: imported, count: imported.length });
  if (backgrounds.length) folders.push({ kind: "assets", id: "backgrounds", name: "Fonds", items: backgrounds, count: backgrounds.length });
  if (music.length) folders.push({ kind: "assets", id: "music", name: "Musiques", items: music, count: music.length });
  if (signatures.length) folders.push({ kind: "assets", id: "signatures", name: "Signatures", items: signatures, count: signatures.length });
  return folders;
}

export function mediaTitle(item: MediaLibraryItem): string {
  if (item.category === "import") return item.label;
  if (item.category === "avatar") return `Avatar brut · ${formatHint(item)}`;
  if (item.category === "render") {
    const kind = containerOf(item);
    const extra = item.transparent ? " · transparent" : "";
    return `Rendu final · ${kind}${extra} · ${formatHint(item)}`;
  }
  if (item.category === "voice") return "Voix";
  if (item.category === "insert") return "Image";
  if (item.category === "override_logo") return "Logo de la vidéo";
  return item.label;
}

/** Projets affichés d'un coup dans la liste des avatars. */
export const AVATAR_PAGE = 8;

export interface AvatarGroup {
  id: string;
  name: string;
  current: boolean;
  archived: boolean;
  /** Une vidéo par format. */
  variants: MediaLibraryItem[];
}

/** Vidéos d'avatar par projet : celui du montage d'abord, puis l'ordre reçu du serveur (modifiés récemment en tête). */
export function groupAvatars(items: readonly MediaLibraryItem[], currentProjectId: string): AvatarGroup[] {
  const groups = new Map<string, AvatarGroup>();
  for (const item of items) {
    if (item.category !== "avatar") continue;
    const id = item.sourceProjectId ?? item.id;
    const group = groups.get(id) ?? {
      id,
      name: item.sourceProjectTopic ?? item.label,
      current: id === currentProjectId,
      archived: item.archived === true,
      variants: [],
    };
    group.variants.push(item);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => Number(b.current) - Number(a.current));
}

/** « Inès · 12 s · 14 déc. 2026 ». */
export function avatarMeta(group: AvatarGroup): string {
  const first = group.variants[0];
  const created = first?.createdAt ? new Date(first.createdAt) : null;
  return [
    first?.character,
    first?.durationSeconds ? formatDuration(first.durationSeconds) : null,
    created && !Number.isNaN(created.getTime())
      ? created.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" })
      : null,
    group.current ? "ce montage" : null,
    group.archived ? "archivé" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** `inFolder` : le nom du projet est déjà écrit sur son dossier, inutile de le répéter. */
export function mediaMeta(item: MediaLibraryItem, inFolder = false): string {
  const parts: string[] = [];
  if (!inFolder && item.sourceProjectTopic && item.category !== "import") parts.push(item.sourceProjectTopic);
  if (item.durationSeconds && item.durationSeconds > 0) parts.push(formatDuration(item.durationSeconds));
  if (item.archived) parts.push("archivé");
  if (item.voiceStale) parts.push("voix périmée");
  return parts.join(" · ");
}

export function containerOf(item: MediaLibraryItem): "MP4" | "WebM" | "fichier" {
  const path = item.media?.storagePath ?? "";
  if (path.toLowerCase().endsWith(".webm")) return "WebM";
  if (path.toLowerCase().endsWith(".mp4")) return "MP4";
  return "fichier";
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = Math.round(total - m * 60);
  return m > 0 ? `${m} min ${s} s` : `${s} s`;
}

export function formatHint(item: MediaLibraryItem): string {
  const match = item.label.match(/(9:16|4:5|1:1|16:9)/);
  return match?.[1] ?? "vidéo";
}
