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

// Gestion des dossiers de l'utilisateur. Les règles viennent de organization.ts.
// Chaque modification relit les dossiers du compte dans une transaction : Firestore la rejoue si cet ensemble change.
// Ces transactions ne sont pas couvertes par les tests automatiques, qui n'appellent pas Firestore.

const folders = () => adminDb().collection("folders");
const projects = () => adminDb().collection("projects");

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
export async function createFolder(uid: string, rawName: unknown, parentId: string | null): Promise<Folder> {
  const ref = folders().doc();
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(folders().where("ownerUid", "==", uid));
    const existing = snapshot.docs.flatMap((doc) => {
      const folder = toOwned(doc);
      return folder ? [folder] : [];
    });
    const plan = planFolderCreate(uid, rawName, parentId, existing);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    transaction.set(ref, {
      ownerUid: uid,
      name: plan.name,
      parentId: plan.parentId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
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
    const plan = planFolderUpdate(uid, id, patch, foldersForPlan);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    if (plan.writes === 0) return;
    transaction.update(ref, {
      ...(plan.name !== undefined ? { name: plan.name } : {}),
      ...(patch.parentId !== undefined ? { parentId: plan.parentId } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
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
    for (const update of plan.updates) {
      const target = (update.collection === "folders" ? folders() : projects()).doc(update.id);
      transaction.update(target, { ...update.fields, updatedAt: FieldValue.serverTimestamp() });
    }
    transaction.delete(ref);
  });
}
