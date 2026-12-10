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
  /** Null : projet Short historique. */
  kind: "montage" | null;
}

export type LibraryView =
  | { kind: "all" }
  | { kind: "catalog" }
  | { kind: "favorites" }
  | { kind: "archives" }
  | { kind: "folder"; id: string };

export type SortKey = "topic" | "createdAt" | "updatedAt";
export type SortDirection = "asc" | "desc";

/** Même clé que le Manager : les dossiers dépliés restent partagés avec Dépenses. */
export const LIBRARY_OPEN_FOLDERS_KEY = "vox-folders-open";

export const VIEW_LABELS: Record<Exclude<LibraryView["kind"], "folder">, string> = {
  all: "Projets",
  catalog: "Tous les projets",
  favorites: "Favoris",
  archives: "Archives",
};

const active = (project: ProjectCard) => project.archivedAt === null;

/** Projets de la vue, avant recherche et tri. « Projets » ne montre que les non classés. Les archives sortent des vues actives. */
export function projectsInView(projects: readonly ProjectCard[], view: LibraryView): ProjectCard[] {
  if (view.kind === "archives") return projects.filter((project) => project.archivedAt !== null);
  if (view.kind === "favorites") return projects.filter((project) => active(project) && project.favorite);
  if (view.kind === "folder") return projects.filter((project) => active(project) && project.folderId === view.id);
  if (view.kind === "catalog") return projects.filter(active);
  return projects.filter((project) => active(project) && project.folderId === null);
}

/** Projets actifs du dossier et de ses descendants. Chaque projet compte une fois. */
export function folderCounts(projects: readonly ProjectCard[], folders: readonly Pick<Folder, "id" | "parentId">[]): Map<string, number> {
  const direct = new Map<string, number>();
  for (const project of projects) {
    if (!active(project) || !project.folderId) continue;
    direct.set(project.folderId, (direct.get(project.folderId) ?? 0) + 1);
  }
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    const list = children.get(folder.parentId) ?? [];
    list.push(folder.id);
    children.set(folder.parentId, list);
  }
  const totals = new Map<string, number>();
  const visiting = new Set<string>();
  const total = (id: string): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return direct.get(id) ?? 0;
    visiting.add(id);
    let sum = direct.get(id) ?? 0;
    for (const child of children.get(id) ?? []) sum += total(child);
    visiting.delete(id);
    totals.set(id, sum);
    return sum;
  };
  for (const folder of folders) total(folder.id);
  return totals;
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
  const key = folderNameKey(query);
  const base = key && view.kind !== "archives" ? projects.filter(active) : projectsInView(projects, view);
  return sortProjects(filterByStatus(searchProjects(base, query), status), sortKey, direction);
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

/** Texte de la modale. Les fichiers Storage et la fiche Firestore ne partent pas ensemble. */
export function deletionConfirm(topics: readonly string[]): { title: string; body: string } {
  const count = topics.length;
  const title = count > 1 ? `Supprimer ${count} projets ?` : "Supprimer ce projet ?";
  const who = count > 1 ? `Ces ${count} projets seront supprimés définitivement, avec leurs médias` : `« ${topics[0] ?? "Ce projet"} » sera supprimé définitivement, avec ses médias`;
  return {
    title,
    body: [
      `${who} (script, voix, vidéos et rendus).`,
      "Le dossier qui les contient reste. Les fonds, musiques et signatures de la bibliothèque ne sont pas touchés.",
      "Les dépenses du tableau restent jusqu'à une suppression séparée, réservée à Christian. Ce n'est pas de la comptabilité : les médias et l'enveloppe ne sont pas liés à cette action.",
      "Les fichiers et la fiche ne disparaissent pas en une seule opération : si l'un des deux échoue, relance la suppression.",
      "La suppression des médias est irréversible.",
    ].join(" "),
  };
}

export interface DeletionOutcome {
  deleted: readonly string[];
  notFound: readonly string[];
  inProgress: readonly string[];
  failed: readonly string[];
}

/** Message seulement s'il reste des projets. Les identifiants supprimés sortent de la liste tout de suite. */
export function deletionRemainder(outcome: DeletionOutcome): string | null {
  const lines: string[] = [];
  if (outcome.deleted.length > 0) {
    lines.push(outcome.deleted.length > 1 ? `${outcome.deleted.length} projets ont été supprimés.` : "1 projet a été supprimé.");
  }
  if (outcome.inProgress.length > 0) {
    lines.push(
      outcome.inProgress.length > 1
        ? `${outcome.inProgress.length} projets ont une génération ou un rendu en cours. Ils sont conservés.`
        : "1 projet a une génération ou un rendu en cours. Il est conservé.",
    );
  }
  if (outcome.failed.length > 0) {
    lines.push(
      outcome.failed.length > 1
        ? `${outcome.failed.length} projets n'ont pas pu être supprimés. Réessaie : un fichier peut déjà avoir disparu alors que la fiche est encore là.`
        : "1 projet n'a pas pu être supprimé. Réessaie : un fichier peut déjà avoir disparu alors que la fiche est encore là.",
    );
  }
  if (outcome.notFound.length > 0) {
    lines.push(outcome.notFound.length > 1 ? `${outcome.notFound.length} projets étaient déjà absents.` : "1 projet était déjà absent.");
  }
  return lines.length > 0 && (outcome.inProgress.length > 0 || outcome.failed.length > 0 || outcome.notFound.length > 0) ? lines.join(" ") : null;
}

export function childFolders<T extends Pick<Folder, "id" | "parentId" | "name">>(folders: readonly T[], parentId: string | null): T[] {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
