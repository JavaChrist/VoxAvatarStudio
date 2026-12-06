// Classement des projets (dossiers, favoris, archives). Règles pures, sans Firestore :
// la lecture ne réécrit rien, et les plans d'écriture décrivent une transaction à appliquer plus tard.

/** Profondeur maximale d'un dossier. La racine compte pour 1. */
export const MAX_FOLDER_DEPTH = 8;

/** Longueur d'un nom de dossier, une fois les espaces de bord retirés. */
export const FOLDER_NAME_LIMITS = { min: 1, max: 80 } as const;

/** Identifiant Firestore accepté pour un dossier ou un projet. */
const ID_PATTERN = /^[A-Za-z0-9]{1,64}$/;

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

const isId = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value);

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
