// Classement des projets (dossiers, favoris, archives). Règles pures, sans Firestore :
// la lecture ne réécrit rien, et les plans d'écriture décrivent une transaction à appliquer plus tard.

/** Profondeur maximale d'un dossier. La racine compte pour 1. */
export const MAX_FOLDER_DEPTH = 8;

/** Longueur d'un nom de dossier, une fois les espaces de bord retirés. */
export const FOLDER_NAME_LIMITS = { min: 1, max: 80 } as const;

/** Identifiant Firestore accepté pour un dossier ou un projet. */
const ID_PATTERN = /^[A-Za-z0-9]{1,64}$/;

/** Nombre maximal d'écritures d'une transaction Firestore. Au-delà, on refuse tout plutôt que d'écrire en partie. */
export const MAX_TRANSACTION_WRITES = 500;

export const isStoredId = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value);

export interface Folder {
  id: string;
  ownerUid: string;
  name: string;
  /** null : dossier à la racine. */
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dossier réduit à ce que les règles de classement ont besoin de connaître. */
export interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
}

/** Classement lu sur un projet. Les trois valeurs ont un défaut : rien n'est obligatoire dans Firestore. */
export interface ProjectPlacement {
  /** null : le projet est dans « Non classés ». */
  folderId: string | null;
  favorite: boolean;
  /** null : projet actif. Présent : archivé, sans perdre folderId. */
  archivedAt: string | null;
}

const UNPLACED: ProjectPlacement = { folderId: null, favorite: false, archivedAt: null };

const isId = isStoredId;

/** Clé de comparaison : casse, accents et espaces ne distinguent pas deux noms. */
export function folderNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr");
}

/** Nom affichable, ou null s'il est vide ou trop long. */
export function cleanFolderName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < FOLDER_NAME_LIMITS.min || name.length > FOLDER_NAME_LIMITS.max) return null;
  return name;
}

function readInstant(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function") {
    const date = (value as { toDate: () => unknown }).toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

/**
 * Lit le classement d'un document projet. Un document d'avant les dossiers, ou un champ illisible,
 * donne un projet non classé, non favori et actif. Cette fonction n'écrit rien.
 */
export function readPlacement(data: unknown): ProjectPlacement {
  if (typeof data !== "object" || data === null) return UNPLACED;
  const record = data as Record<string, unknown>;
  return {
    folderId: isId(record.folderId) ? record.folderId : null,
    favorite: record.favorite === true,
    archivedAt: readInstant(record.archivedAt),
  };
}

export type PlacementRefusal = "cycle" | "too_deep" | "missing_parent";

/**
 * Autorise à placer un dossier (id null : un dossier neuf) sous parentId.
 * Refuse un cycle, un parent inconnu, ou une profondeur au-delà de 8.
 */
export function canPlaceFolder(
  id: string | null,
  parentId: string | null,
  parentById: ReadonlyMap<string, string | null>,
): { ok: true; depth: number } | { ok: false; reason: PlacementRefusal } {
  if (parentId !== null && !parentById.has(parentId)) return { ok: false, reason: "missing_parent" };

  const seen = new Set<string>();
  let depth = 1;
  let cursor = parentId;
  while (cursor !== null) {
    if (id !== null && cursor === id) return { ok: false, reason: "cycle" };
    if (seen.has(cursor)) return { ok: false, reason: "cycle" };
    seen.add(cursor);
    depth += 1;
    if (depth > MAX_FOLDER_DEPTH) return { ok: false, reason: "too_deep" };
    const parent = parentById.get(cursor);
    if (parent === undefined) return { ok: false, reason: "missing_parent" };
    cursor = parent;
  }
  return { ok: true, depth };
}

/** Vrai si un autre dossier du même parent porte déjà ce nom, accents et casse ignorés. */
export function hasSiblingName(name: string, parentId: string | null, folders: readonly FolderNode[], exceptId?: string): boolean {
  const key = folderNameKey(name);
  return folders.some((folder) => folder.parentId === parentId && folder.id !== exceptId && folderNameKey(folder.name) === key);
}

/** Une écriture à appliquer avec toutes les autres, ou pas du tout. */
export interface DocumentUpdate {
  collection: "folders" | "projects";
  id: string;
  fields: { parentId?: string | null; folderId?: string | null };
}

export interface FolderDeletionPlan {
  /** Le seul document supprimé. Aucun projet, aucun média. */
  deleteFolderId: string;
  updates: DocumentUpdate[];
}

/**
 * Supprimer un dossier rattache ses sous-dossiers et ses projets directs à son parent
 * (null si le dossier était à la racine). Les petits-enfants restent dans leur sous-dossier.
 * Le plan est atomique : 00B devra l'appliquer dans une transaction.
 */
export function planFolderDeletion(folderId: string, folders: readonly FolderNode[], projectFolderIds: readonly { id: string; folderId: string | null }[]): FolderDeletionPlan | null {
  const folder = folders.find((item) => item.id === folderId);
  if (!folder) return null;
  const parentId = folder.parentId;
  const updates: DocumentUpdate[] = [];
  for (const child of folders) {
    if (child.parentId === folderId) updates.push({ collection: "folders", id: child.id, fields: { parentId } });
  }
  for (const project of projectFolderIds) {
    if (project.folderId === folderId) updates.push({ collection: "projects", id: project.id, fields: { folderId: parentId } });
  }
  return { deleteFolderId: folderId, updates };
}

/** Archiver conserve le dossier d'origine : seul archivedAt change. */
export function planArchive(placement: ProjectPlacement, archivedAt: string): { folderId: string | null; favorite: boolean; archivedAt: string } {
  return { folderId: placement.folderId, favorite: placement.favorite, archivedAt };
}

/** Dossier lu avec son propriétaire, pour refuser un document d'un autre compte. */
export interface OwnedFolder extends FolderNode {
  ownerUid: string;
}

/** Projet concerné par un rattachement. archivedAt est informatif : un projet archivé est traité comme les autres. */
export interface PlacedProject {
  id: string;
  folderId: string | null;
  ownerUid: string;
  favorite?: boolean;
  archivedAt?: string | null;
}

export type FolderPlanError =
  | "invalid_name"
  | "invalid_parent"
  | "duplicate_name"
  | "missing_parent"
  | "not_found"
  | "not_owner"
  | "cycle"
  | "too_deep"
  | "too_many_writes"
  | "empty_patch"
  | "empty_selection"
  | "conflict";

export type FolderPlanFailure = { ok: false; error: FolderPlanError; message: string };

export interface FolderCreatePlan {
  ok: true;
  name: string;
  parentId: string | null;
  writes: 1;
}

export interface FolderUpdatePlan {
  ok: true;
  id: string;
  name?: string;
  parentId?: string | null;
  writes: number;
}

const fail = (error: FolderPlanError, message: string): FolderPlanFailure => ({ ok: false, error, message });

const parentMap = (folders: readonly FolderNode[]) => new Map(folders.map((folder) => [folder.id, folder.parentId]));

/** Niveaux sous le dossier, lui non compris. 0 s'il n'a pas d'enfant. */
export function levelsBelow(id: string, folders: readonly FolderNode[]): number {
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (folder.parentId === null) continue;
    const list = children.get(folder.parentId) ?? [];
    list.push(folder.id);
    children.set(folder.parentId, list);
  }
  let max = 0;
  const seen = new Set<string>();
  const walk = (node: string, depth: number) => {
    if (seen.has(node)) return;
    seen.add(node);
    max = Math.max(max, depth);
    for (const child of children.get(node) ?? []) walk(child, depth + 1);
  };
  walk(id, 0);
  return max;
}

function ownFolder(actorUid: string, folderId: string, folders: readonly OwnedFolder[]): OwnedFolder | FolderPlanFailure {
  const folder = folders.find((item) => item.id === folderId);
  if (!folder) return fail("not_found", "Dossier introuvable.");
  if (folder.ownerUid !== actorUid) return fail("not_owner", "Dossier introuvable.");
  return folder;
}

function parentOwned(actorUid: string, parentId: string | null, folders: readonly OwnedFolder[]): true | FolderPlanFailure {
  if (parentId === null) return true;
  if (!isStoredId(parentId)) return fail("invalid_parent", "Dossier parent invalide.");
  const parent = folders.find((item) => item.id === parentId);
  if (!parent) return fail("missing_parent", "Le dossier parent n'existe pas.");
  if (parent.ownerUid !== actorUid) return fail("not_owner", "Dossier introuvable.");
  return true;
}

/** Crée un dossier à la racine (parentId null) ou sous un parent appartenant au même compte. */
export function planFolderCreate(
  actorUid: string,
  rawName: unknown,
  parentId: string | null,
  folders: readonly OwnedFolder[],
): FolderCreatePlan | FolderPlanFailure {
  const name = cleanFolderName(rawName);
  if (!name) return fail("invalid_name", "Le nom du dossier est vide ou trop long.");
  const parent = parentOwned(actorUid, parentId, folders);
  if (parent !== true) return parent;
  if (hasSiblingName(name, parentId, folders)) {
    return fail("duplicate_name", "Un dossier du même niveau porte déjà ce nom.");
  }
  const placed = canPlaceFolder(null, parentId, parentMap(folders));
  if (!placed.ok) {
    if (placed.reason === "too_deep") return fail("too_deep", "Un dossier ne peut pas dépasser 8 niveaux.");
    if (placed.reason === "cycle") return fail("cycle", "Ce déplacement créerait une boucle.");
    return fail("missing_parent", "Le dossier parent n'existe pas.");
  }
  return { ok: true, name, parentId, writes: 1 };
}

/**
 * Renomme, déplace, ou les deux. La profondeur compte les descendants.
 * parentId absent : on ne change pas le parent. name absent : on ne change pas le nom.
 */
export function planFolderUpdate(
  actorUid: string,
  folderId: string,
  patch: { name?: unknown; parentId?: string | null },
  folders: readonly OwnedFolder[],
): FolderUpdatePlan | FolderPlanFailure {
  if (patch.name === undefined && patch.parentId === undefined) {
    return fail("empty_patch", "Indique un nom ou un dossier parent.");
  }
  const current = ownFolder(actorUid, folderId, folders);
  if (!("id" in current)) return current;

  let nextName = current.name;
  if (patch.name !== undefined) {
    const cleaned = cleanFolderName(patch.name);
    if (!cleaned) return fail("invalid_name", "Le nom du dossier est vide ou trop long.");
    nextName = cleaned;
  }
  const parentId = patch.parentId === undefined ? current.parentId : patch.parentId;
  const parent = parentOwned(actorUid, parentId, folders);
  if (parent !== true) return parent;
  if (hasSiblingName(nextName, parentId, folders, current.id)) {
    return fail("duplicate_name", "Un dossier du même niveau porte déjà ce nom.");
  }

  if (parentId !== current.parentId) {
    const placed = canPlaceFolder(current.id, parentId, parentMap(folders));
    if (!placed.ok) {
      if (placed.reason === "cycle") return fail("cycle", "Ce déplacement créerait une boucle entre dossiers.");
      if (placed.reason === "too_deep") return fail("too_deep", "Un dossier ne peut pas dépasser 8 niveaux.");
      return fail("missing_parent", "Le dossier parent n'existe pas.");
    }
    const deepest = placed.depth + levelsBelow(current.id, folders);
    if (deepest > MAX_FOLDER_DEPTH) return fail("too_deep", "Ce déplacement ferait dépasser 8 niveaux à un sous-dossier.");
  }

  const renamed = patch.name !== undefined;
  const writes = renamed || parentId !== current.parentId ? 1 : 0;
  return { ok: true, id: current.id, ...(renamed ? { name: nextName } : {}), parentId, writes };
}

function reparentNameClash(folder: FolderNode, folders: readonly FolderNode[]): boolean {
  const moving = folders.filter((item) => item.parentId === folder.id);
  const taken = new Set(
    folders.filter((item) => item.parentId === folder.parentId && item.id !== folder.id).map((item) => folderNameKey(item.name)),
  );
  for (const child of moving) {
    const key = folderNameKey(child.name);
    if (taken.has(key)) return true;
    taken.add(key);
  }
  return false;
}

/**
 * Suppression atomique. Les projets directs, archivés compris, et les sous-dossiers remontent au parent.
 * Aucune écriture ne supprime un projet. Trop d'écritures : refus, plan vide.
 */
export function planFolderDelete(
  actorUid: string,
  folderId: string,
  folders: readonly OwnedFolder[],
  projects: readonly PlacedProject[],
): ({ ok: true } & FolderDeletionPlan & { writes: number }) | FolderPlanFailure {
  const folder = ownFolder(actorUid, folderId, folders);
  if (!("id" in folder)) return folder;
  const foreign = projects.find((project) => project.folderId === folderId && project.ownerUid !== actorUid);
  if (foreign) return fail("not_owner", "Dossier introuvable.");
  if (reparentNameClash(folder, folders)) {
    return fail(
      "duplicate_name",
      "Impossible de supprimer ce dossier : un dossier du niveau de destination porte déjà le même nom qu'un sous-dossier à rattacher.",
    );
  }
  const deletion = planFolderDeletion(folderId, folders, projects);
  if (!deletion) return fail("not_found", "Dossier introuvable.");
  const writes = deletion.updates.length + 1;
  if (writes > MAX_TRANSACTION_WRITES) {
    return fail("too_many_writes", "Cette suppression touche trop de documents pour rester atomique. Rien n'a été modifié.");
  }
  return { ok: true, ...deletion, writes };
}

export interface ProjectMovePlan {
  ok: true;
  folderId: string | null;
  projectIds: string[];
  /** Seul champ de classement écrit. Vide si chaque projet est déjà à destination. */
  updates: { id: string; folderId: string | null }[];
  writes: number;
}

/**
 * Déplace un ou plusieurs projets. folderId null : Non classés.
 * Toute la sélection est refusée si un seul projet ou le dossier cible est illisible.
 * Les identifiants sont dédupliqués. Aucun autre champ de projet n'est prévu dans le plan.
 */
export function planProjectMove(
  actorUid: string,
  rawIds: unknown,
  rawFolderId: unknown,
  projects: readonly PlacedProject[],
  folders: readonly OwnedFolder[],
): ProjectMovePlan | FolderPlanFailure {
  if (!Array.isArray(rawIds)) return fail("empty_selection", "Indique les projets à déplacer.");
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    if (!isStoredId(raw)) return fail("not_found", "Projet introuvable.");
    if (seen.has(raw)) continue;
    seen.add(raw);
    ids.push(raw);
  }
  if (ids.length === 0) return fail("empty_selection", "Sélectionne au moins un projet.");

  let folderId: string | null;
  if (rawFolderId === null) folderId = null;
  else if (isStoredId(rawFolderId)) {
    const target = folders.find((folder) => folder.id === rawFolderId);
    if (!target) return fail("missing_parent", "Le dossier de destination n'existe pas.");
    if (target.ownerUid !== actorUid) return fail("not_owner", "Dossier introuvable.");
    folderId = target.id;
  } else return fail("invalid_parent", "Dossier de destination invalide.");

  const updates: { id: string; folderId: string | null }[] = [];
  for (const id of ids) {
    const project = projects.find((item) => item.id === id);
    if (!project) return fail("not_found", "Projet introuvable.");
    if (project.ownerUid !== actorUid) return fail("not_owner", "Projet introuvable.");
    if (project.folderId !== folderId) updates.push({ id, folderId });
  }
  if (updates.length > MAX_TRANSACTION_WRITES) {
    return fail("too_many_writes", "Ce déplacement touche trop de projets pour rester atomique. Rien n'a été modifié.");
  }
  return { ok: true, folderId, projectIds: ids, updates, writes: updates.length };
}

/**
 * Dossier d'un projet neuf. null : ne pas écrire folderId, le projet reste non classé.
 * Un identifiant exige un dossier du même compte, relu dans la transaction d'écriture.
 */
export function planNewProjectFolder(
  actorUid: string,
  rawFolderId: unknown,
  folders: readonly OwnedFolder[],
): { ok: true; folderId: string | null } | FolderPlanFailure {
  if (rawFolderId === undefined || rawFolderId === null) return { ok: true, folderId: null };
  if (!isStoredId(rawFolderId)) return fail("invalid_parent", "Dossier de destination invalide.");
  const target = folders.find((folder) => folder.id === rawFolderId);
  if (!target) return fail("missing_parent", "Le dossier de destination n'existe pas.");
  if (target.ownerUid !== actorUid) return fail("not_owner", "Dossier introuvable.");
  return { ok: true, folderId: target.id };
}

export interface ProjectFlagPlan {
  ok: true;
  updates: { id: string; favorite?: boolean; archived?: boolean }[];
  writes: number;
}

/**
 * Favori ou archive. folderId n'est jamais dans le plan : l'archivage garde le dossier.
 * archived true pose une date côté serveur ; false la retire. Un seul des deux champs par appel.
 */
export function planProjectFlags(
  actorUid: string,
  rawIds: unknown,
  patch: { favorite?: boolean; archived?: boolean },
  projects: readonly PlacedProject[],
): ProjectFlagPlan | FolderPlanFailure {
  const favorite = patch.favorite;
  const archived = patch.archived;
  if ((favorite === undefined) === (archived === undefined)) {
    return fail("empty_patch", "Indique un favori ou un archivage, pas les deux.");
  }
  if (favorite !== undefined && typeof favorite !== "boolean") return fail("empty_patch", "Favori invalide.");
  if (archived !== undefined && typeof archived !== "boolean") return fail("empty_patch", "Archivage invalide.");
  if (!Array.isArray(rawIds)) return fail("empty_selection", "Sélectionne au moins un projet.");
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    if (!isStoredId(raw)) return fail("not_found", "Projet introuvable.");
    if (seen.has(raw)) continue;
    seen.add(raw);
    ids.push(raw);
  }
  if (ids.length === 0) return fail("empty_selection", "Sélectionne au moins un projet.");
  const updates: ProjectFlagPlan["updates"] = [];
  for (const id of ids) {
    const project = projects.find((item) => item.id === id);
    if (!project) return fail("not_found", "Projet introuvable.");
    if (project.ownerUid !== actorUid) return fail("not_owner", "Projet introuvable.");
    if (favorite !== undefined && (project.favorite === true) !== favorite) updates.push({ id, favorite });
    if (archived === true && !project.archivedAt) updates.push({ id, archived: true });
    if (archived === false && project.archivedAt) updates.push({ id, archived: false });
  }
  if (updates.length > MAX_TRANSACTION_WRITES) {
    return fail("too_many_writes", "Cette opération touche trop de projets pour rester atomique. Rien n'a été modifié.");
  }
  return { ok: true, updates, writes: updates.length };
}
