// Règles d'affichage de la bibliothèque de projets. Aucun accès réseau.
import { MAX_FOLDER_DEPTH, canPlaceFolder, folderNameKey, levelsBelow, type Folder } from "./organization.ts";
import type { DurationPreset, ProjectStatus, Tone, VideoFormat } from "./schema";

/** Carte légère : pas de script, de voix, d'avatar ni de rendu. */
export interface ProjectCard {
  id: string;
  topic: string;
  tone: Tone;
  duration: DurationPreset;
  formats: VideoFormat[];
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  folderId: string | null;
  favorite: boolean;
  archivedAt: string | null;
  thumbnail: string | null;
}

export type LibraryView =
  | { kind: "all" }
  | { kind: "unsorted" }
  | { kind: "favorites" }
  | { kind: "archives" }
  | { kind: "folder"; id: string };

export type SortKey = "topic" | "createdAt" | "updatedAt";
export type SortDirection = "asc" | "desc";

export const VIEW_LABELS: Record<Exclude<LibraryView["kind"], "folder">, string> = {
  all: "Tous les projets",
  unsorted: "Non classés",
  favorites: "Favoris",
  archives: "Archives",
};

const active = (project: ProjectCard) => project.archivedAt === null;

/** Projets de la vue, avant recherche et tri. Les archives sortent des vues actives. */
export function projectsInView(projects: readonly ProjectCard[], view: LibraryView): ProjectCard[] {
  if (view.kind === "archives") return projects.filter((project) => project.archivedAt !== null);
  if (view.kind === "favorites") return projects.filter((project) => active(project) && project.favorite);
  if (view.kind === "unsorted") return projects.filter((project) => active(project) && project.folderId === null);
  if (view.kind === "folder") return projects.filter((project) => active(project) && project.folderId === view.id);
  return projects.filter(active);
}

/** Projets directs non archivés, pour le compteur d'un dossier. */
export function directCounts(projects: readonly ProjectCard[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const project of projects) {
    if (!active(project) || !project.folderId) continue;
    counts.set(project.folderId, (counts.get(project.folderId) ?? 0) + 1);
  }
  return counts;
}

export function searchProjects(projects: readonly ProjectCard[], query: string): ProjectCard[] {
  const key = folderNameKey(query);
  if (!key) return [...projects];
  return projects.filter((project) => folderNameKey(project.topic).includes(key));
}

export function filterByStatus(projects: readonly ProjectCard[], status: ProjectStatus | "all"): ProjectCard[] {
  if (status === "all") return [...projects];
  return projects.filter((project) => project.status === status);
}

export function sortProjects(projects: readonly ProjectCard[], key: SortKey, direction: SortDirection): ProjectCard[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...projects].sort((a, b) => {
    const left = key === "topic" ? folderNameKey(a.topic) : a[key];
    const right = key === "topic" ? folderNameKey(b.topic) : b[key];
    return left.localeCompare(right, "fr") * factor;
  });
}

export function visibleProjects(
  projects: readonly ProjectCard[],
  view: LibraryView,
  query: string,
  status: ProjectStatus | "all",
  sortKey: SortKey,
  direction: SortDirection,
): ProjectCard[] {
  return sortProjects(filterByStatus(searchProjects(projectsInView(projects, view), query), status), sortKey, direction);
}

/** Bascule un identifiant dans la sélection. Les identifiants hors de la liste visible sont retirés. */
export function selectionWithin(selected: readonly string[], visibleIds: readonly string[], toggleId?: string): string[] {
  const allowed = new Set(visibleIds);
  const next = new Set(selected.filter((id) => allowed.has(id)));
  if (toggleId && allowed.has(toggleId)) {
    if (next.has(toggleId)) next.delete(toggleId);
    else next.add(toggleId);
  }
  return [...next];
}

export function breadcrumb(folderId: string, folders: readonly Pick<Folder, "id" | "name" | "parentId">[]): { id: string; name: string }[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  let cursor: string | null = folderId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = byId.get(cursor);
    if (!folder) break;
    chain.push({ id: folder.id, name: folder.name });
    cursor = folder.parentId;
  }
  return chain.reverse();
}

/** Destination d'un dossier glissé : refuse un cycle, un parent inconnu et une profondeur qui entraîne les descendants. */
export function folderDropAllowed(dragId: string, parentId: string | null, folders: readonly Pick<Folder, "id" | "parentId">[]): boolean {
  const placed = canPlaceFolder(dragId, parentId, new Map(folders.map((folder) => [folder.id, folder.parentId])));
  if (!placed.ok) return false;
  const nodes = folders.map((folder) => ({ id: folder.id, parentId: folder.parentId, name: "" }));
  return placed.depth + levelsBelow(dragId, nodes) <= MAX_FOLDER_DEPTH;
}

export function childFolders<T extends Pick<Folder, "id" | "parentId" | "name">>(folders: readonly T[], parentId: string | null): T[] {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
