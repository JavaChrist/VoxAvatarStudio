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

export function filterLibraryItems(
  items: readonly MediaLibraryItem[],
  options: { query: string; category: "all" | MediaCategory; origin: "all" | "current" | "others"; currentProjectId: string },
): MediaLibraryItem[] {
  const needle = options.query.trim().toLowerCase();
  return items.filter((item) => {
    if (options.category !== "all" && item.category !== options.category) return false;
    if (options.origin === "current" && item.sourceProjectId !== options.currentProjectId) return false;
    if (options.origin === "others" && (!item.sourceProjectId || item.sourceProjectId === options.currentProjectId)) return false;
    if (!needle) return true;
    const hay = `${item.label} ${item.sourceProjectTopic ?? ""}`.toLowerCase();
    return hay.includes(needle);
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

export function mediaMeta(item: MediaLibraryItem): string {
  const parts: string[] = [];
  if (item.sourceProjectTopic && item.category !== "import") parts.push(item.sourceProjectTopic);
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

function formatHint(item: MediaLibraryItem): string {
  const match = item.label.match(/(9:16|4:5|1:1|16:9)/);
  return match?.[1] ?? "vidéo";
}
