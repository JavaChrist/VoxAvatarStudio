import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_TRANSACTION_WRITES,
  planFolderCreate,
  planFolderDelete,
  planFolderUpdate,
  type OwnedFolder,
  type PlacedProject,
} from "./organization.ts";

const me = "me";

const folder = (id: string, name: string, parentId: string | null, ownerUid = me): OwnedFolder => ({
  id,
  name,
  parentId,
  ownerUid,
});

function chain(depth: number): OwnedFolder[] {
  const folders: OwnedFolder[] = [];
  let parentId: string | null = null;
  for (let level = 1; level <= depth; level += 1) {
    const id = `n${level}`;
    folders.push(folder(id, `Niveau ${level}`, parentId));
    parentId = id;
  }
  return folders;
}

describe("création et renommage", () => {
  const tree = [folder("racine", "Clients", null), folder("enfant", "Été", "racine")];

  it("crée un dossier à la racine et un sous-dossier", () => {
    assert.deepEqual(planFolderCreate(me, "  Archives  ", null, tree), {
      ok: true,
      name: "Archives",
      parentId: null,
      writes: 1,
    });
    const nested = planFolderCreate(me, "Août", "racine", tree);
    assert.equal(nested.ok && nested.parentId, "racine");
  });

  it("renomme sans changer le parent", () => {
    const plan = planFolderUpdate(me, "enfant", { name: "Automne" }, tree);
    assert.equal(plan.ok && plan.name, "Automne");
    assert.equal(plan.ok && plan.parentId, "racine");
  });

  it("rejette un nom vide, un doublon normalisé, un parent absent et un autre compte", () => {
    assert.equal(planFolderCreate(me, "   ", null, tree).ok, false);
    assert.equal((planFolderCreate(me, "ete", "racine", tree) as { error?: string }).error, "duplicate_name");
    assert.equal((planFolderCreate(me, "Nord", "inconnu", tree) as { error?: string }).error, "missing_parent");
    const foreign = [folder("secret", "Secret", null, "autre")];
    assert.equal((planFolderUpdate(me, "secret", { name: "Autre" }, foreign) as { error?: string }).error, "not_owner");
    assert.equal((planFolderCreate(me, "Nord", "secret", foreign) as { error?: string }).error, "not_owner");
  });
});

describe("déplacement", () => {
  const tree = [folder("a", "A", null), folder("b", "B", "a"), folder("c", "C", "b"), folder("cote", "Côté", null)];

  it("refuse un cycle direct, un cycle indirect, et une profondeur qui entraîne les descendants", () => {
    assert.equal((planFolderUpdate(me, "a", { parentId: "b" }, tree) as { error?: string }).error, "cycle");
    assert.equal((planFolderUpdate(me, "a", { parentId: "c" }, tree) as { error?: string }).error, "cycle");
    const deep = [...chain(8), folder("cote", "Côté", null)];
    assert.equal((planFolderCreate(me, "Trop", "n8", deep) as { error?: string }).error, "too_deep");
    assert.equal((planFolderUpdate(me, "n1", { parentId: "cote" }, deep) as { error?: string }).error, "too_deep");
  });

  it("déplace un dossier vers la racine", () => {
    const plan = planFolderUpdate(me, "b", { parentId: null }, tree);
    assert.deepEqual(plan.ok ? { parentId: plan.parentId, writes: plan.writes } : plan, { parentId: null, writes: 1 });
  });
});

describe("suppression", () => {
  it("rattache au parent, y compris un projet archivé, et n'efface aucun projet", () => {
    const folders = [folder("racine", "Clients", null), folder("enfant", "Été", "racine"), folder("petit", "Août", "enfant")];
    const projects: PlacedProject[] = [
      { id: "actif", folderId: "enfant", ownerUid: me, archivedAt: null },
      { id: "archive", folderId: "enfant", ownerUid: me, archivedAt: "2026-12-06T00:00:00.000Z" },
      { id: "ailleurs", folderId: "racine", ownerUid: me },
    ];
    const plan = planFolderDelete(me, "enfant", folders, projects);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.deleteFolderId, "enfant");
    assert.deepEqual(plan.updates, [
      { collection: "folders", id: "petit", fields: { parentId: "racine" } },
      { collection: "projects", id: "actif", fields: { folderId: "racine" } },
      { collection: "projects", id: "archive", fields: { folderId: "racine" } },
    ]);
    assert.equal(JSON.stringify(plan).includes("storage"), false);
  });

  it("renvoie à la racine le contenu d'un dossier racine", () => {
    const plan = planFolderDelete(me, "racine", [folder("racine", "Clients", null), folder("enfant", "Été", "racine")], [
      { id: "projet", folderId: "racine", ownerUid: me },
    ]);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.deepEqual(plan.updates, [
      { collection: "folders", id: "enfant", fields: { parentId: null } },
      { collection: "projects", id: "projet", fields: { folderId: null } },
    ]);
  });

  it("refuse un conflit de nom et un volume qui dépasserait une transaction", () => {
    const folders = [folder("racine", "Clients", null), folder("ete", "Été", "racine"), folder("doublon", "ete", "cible")];
    const clash = planFolderDelete(me, "cible", [...folders, folder("cible", "Cible", "racine")], []);
    assert.equal(clash.ok, false);
    if (!clash.ok) assert.equal(clash.error, "duplicate_name");

    const projects = Array.from({ length: MAX_TRANSACTION_WRITES }, (_, index) => ({
      id: `p${index}`,
      folderId: "racine",
      ownerUid: me,
    }));
    const limited = planFolderDelete(me, "racine", [folder("racine", "Clients", null)], projects);
    assert.equal(limited.ok, false);
    if (!limited.ok) {
      assert.equal(limited.error, "too_many_writes");
      assert.equal("updates" in limited, false);
    }
  });
});
