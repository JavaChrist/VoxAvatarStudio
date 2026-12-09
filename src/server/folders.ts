import "server-only";
import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import {
  planFolderCreate,
  planFolderDelete,
  planFolderUpdate,
  type Folder,
  type FolderPlanFailure,
  type OwnedFolder,
  type PlacedProject,
} from "@/features/projects/organization";
import { adminDb } from "./firebase-admin";
import { folderNameLockId } from "./folder-locks";

// Gestion des dossiers de l'utilisateur. Les règles viennent de organization.ts.
// Chaque modification relit les dossiers du compte dans une transaction : Firestore la rejoue si cet ensemble change.
// Les transactions sont exercées par scripts/folder-emulator.mts, uniquement contre l'émulateur local.

const folders = () => adminDb().collection("folders");
const projects = () => adminDb().collection("projects");
const nameLocks = () => adminDb().collection("folderNameLocks");

const lockRef = (ownerUid: string, parentId: string | null, name: string) =>
  nameLocks().doc(folderNameLockId(ownerUid, parentId, name));

export class FolderActionError extends Error {
  constructor(
    readonly code: FolderPlanFailure["error"],
    message: string,
  ) {
    super(message);
  }
}

const toIso = (value: unknown) =>
  value instanceof Date
    ? value.toISOString()
    : value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function"
      ? ((value as { toDate: () => Date }).toDate().toISOString() ?? new Date(0).toISOString())
      : new Date(0).toISOString();

function toOwned(snapshot: DocumentSnapshot): OwnedFolder | null {
  const data = snapshot.data();
  if (!data || typeof data.ownerUid !== "string" || typeof data.name !== "string") return null;
  const parentId = data.parentId === null ? null : typeof data.parentId === "string" ? data.parentId : null;
  return { id: snapshot.id, ownerUid: data.ownerUid, name: data.name, parentId };
}

function toFolder(snapshot: DocumentSnapshot): Folder | null {
  const owned = toOwned(snapshot);
  if (!owned || owned.ownerUid.length === 0) return null;
  const data = snapshot.data() ?? {};
  return { ...owned, createdAt: toIso(data.createdAt), updatedAt: toIso(data.updatedAt) };
}

function toPlaced(snapshot: DocumentSnapshot): PlacedProject | null {
  const data = snapshot.data();
  if (!data || typeof data.ownerUid !== "string") return null;
  const folderId = typeof data.folderId === "string" ? data.folderId : null;
  const archivedAt = typeof data.archivedAt === "string" ? data.archivedAt : null;
  return { id: snapshot.id, ownerUid: data.ownerUid, folderId, archivedAt };
}

/** Dossiers du compte, triés par nom. Ne crée rien. */
export async function listFolders(uid: string): Promise<Folder[]> {
  const snapshot = await folders().where("ownerUid", "==", uid).get();
  return snapshot.docs
    .flatMap((doc) => {
      const folder = toFolder(doc);
      return folder ? [folder] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/** Crée un dossier à la racine ou sous un parent du même compte. */
export async function createFolder(uid: string, rawName: unknown, parentId: string | null, id?: string): Promise<Folder> {
  const ref = id ? folders().doc(id) : folders().doc();
  if (id) {
    const snapshot = await ref.get();
    if (snapshot.exists) {
      const existing = toFolder(snapshot);
      if (existing && existing.ownerUid === uid) return existing;
      throw new FolderActionError("conflict", "Identifiant déjà pris.");
    }
  }
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(folders().where("ownerUid", "==", uid));
    const existing = snapshot.docs.flatMap((doc) => {
      const folder = toOwned(doc);
      return folder ? [folder] : [];
    });
    const plan = planFolderCreate(uid, rawName, parentId, existing);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    // Lecture du verrou avant toute écriture : deux créations du même nom se sérialisent ici.
    const reserved = lockRef(uid, plan.parentId, plan.name);
    const held = await transaction.get(reserved);
    if (held.exists) throw new FolderActionError("duplicate_name", "Un dossier du même niveau porte déjà ce nom.");
    transaction.set(ref, {
      ownerUid: uid,
      name: plan.name,
      parentId: plan.parentId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.set(reserved, { ownerUid: uid, parentId: plan.parentId, folderId: ref.id });
  });
  const created = toFolder(await ref.get());
  if (!created) throw new FolderActionError("not_found", "Dossier introuvable.");
  return created;
}

/**
 * Renomme ou déplace un dossier. Le parent null ramène à la racine.
 * Une transaction relit tout l'arbre du compte avant d'écrire une seule mise à jour.
 */
export async function updateFolder(
  uid: string,
  id: string,
  patch: { name?: unknown; parentId?: string | null },
  expectedUpdatedAt?: string,
): Promise<Folder> {
  const ref = folders().doc(id);
  await adminDb().runTransaction(async (transaction) => {
    const [direct, snapshot] = await Promise.all([transaction.get(ref), transaction.get(folders().where("ownerUid", "==", uid))]);
    const own = snapshot.docs.flatMap((doc) => {
      const folder = toOwned(doc);
      return folder ? [folder] : [];
    });
    const seen = direct.exists ? toOwned(direct) : null;
    const foldersForPlan = seen && seen.ownerUid !== uid ? [seen, ...own] : own;
    if (expectedUpdatedAt) {
      const current = direct.exists ? toFolder(direct) : null;
      if (!current || current.updatedAt !== expectedUpdatedAt) {
        throw new FolderActionError("conflict", "Ce dossier a été modifié ailleurs.");
      }
    }
    const plan = planFolderUpdate(uid, id, patch, foldersForPlan);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    if (plan.writes === 0 || !seen) return;
    const nextName = plan.name ?? seen.name;
    const nextParent = plan.parentId ?? seen.parentId;
    const previous = lockRef(uid, seen.parentId, seen.name);
    const reserved = lockRef(uid, nextParent, nextName);
    if (previous.id !== reserved.id) {
      const held = await transaction.get(reserved);
      if (held.exists && held.get("folderId") !== id) {
        throw new FolderActionError("duplicate_name", "Un dossier du même niveau porte déjà ce nom.");
      }
    }
    transaction.update(ref, {
      ...(plan.name !== undefined ? { name: plan.name } : {}),
      ...(patch.parentId !== undefined ? { parentId: plan.parentId } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (previous.id !== reserved.id) {
      transaction.delete(previous);
      transaction.set(reserved, { ownerUid: uid, parentId: nextParent, folderId: id });
    }
  });
  const saved = toFolder(await ref.get());
  if (!saved || saved.ownerUid !== uid) throw new FolderActionError("not_found", "Dossier introuvable.");
  return saved;
}

/**
 * Supprime le dossier et rattache ses contenus directs à son parent.
 * Les projets, archivés compris, ne sont pas supprimés. Aucun fichier Storage n'est touché.
 * Au-delà de 500 écritures, la transaction n'est pas lancée : le plan est refusé avant toute écriture.
 */
export async function deleteFolder(uid: string, id: string): Promise<void> {
  const ref = folders().doc(id);
  await adminDb().runTransaction(async (transaction) => {
    const [direct, snapshot, contained] = await Promise.all([
      transaction.get(ref),
      transaction.get(folders().where("ownerUid", "==", uid)),
      transaction.get(projects().where("folderId", "==", id)),
    ]);
    const own = snapshot.docs.flatMap((doc) => {
      const folder = toOwned(doc);
      return folder ? [folder] : [];
    });
    const seen = direct.exists ? toOwned(direct) : null;
    const foldersForPlan = seen && seen.ownerUid !== uid ? [seen, ...own] : own;
    const placed = contained.docs.flatMap((doc) => {
      const project = toPlaced(doc);
      return project ? [project] : [];
    });
    const plan = planFolderDelete(uid, id, foldersForPlan, placed);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    if (!seen) return;
    const moving = own.filter((folder) => folder.parentId === id);
    const reserved = await Promise.all(moving.map(async (folder) => ({ folder, snap: await transaction.get(lockRef(uid, seen.parentId, folder.name)) })));
    for (const { snap } of reserved) {
      if (snap.exists && snap.get("folderId") !== id) {
        throw new FolderActionError(
          "duplicate_name",
          "Impossible de supprimer ce dossier : un dossier du niveau de destination porte déjà le même nom qu'un sous-dossier à rattacher.",
        );
      }
    }
    const lockWrites = 1 + reserved.length * 2;
    if (plan.writes + lockWrites > 500) {
      throw new FolderActionError("too_many_writes", "Cette suppression touche trop de documents pour rester atomique. Rien n'a été modifié.");
    }
    for (const update of plan.updates) {
      const target = (update.collection === "folders" ? folders() : projects()).doc(update.id);
      transaction.update(target, { ...update.fields, updatedAt: FieldValue.serverTimestamp() });
    }
    for (const { folder } of reserved) {
      transaction.delete(lockRef(uid, id, folder.name));
      transaction.set(lockRef(uid, seen.parentId, folder.name), { ownerUid: uid, parentId: seen.parentId, folderId: folder.id });
    }
    transaction.delete(lockRef(uid, seen.parentId, seen.name));
    transaction.delete(ref);
  });
}
