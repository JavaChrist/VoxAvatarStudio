import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_TRANSACTION_WRITES, planNewProjectFolder, planProjectMove, type OwnedFolder, type PlacedProject } from "./organization.ts";

const me = "me";
const folder = (id: string, ownerUid = me): OwnedFolder => ({ id, name: id, parentId: null, ownerUid });
const project = (id: string, folderId: string | null, ownerUid = me): PlacedProject => ({ id, folderId, ownerUid });

describe("déplacement de projets", () => {
  const folders = [folder("clients"), folder("secret", "autre")];
  const projects = [project("a", null), project("b", "clients"), project("c", "clients"), project("eux", null, "autre")];

  it("déplace un projet, un groupe, ou vers Non classés", () => {
    const one = planProjectMove(me, ["a"], "clients", projects, folders);
    assert.deepEqual(one.ok && one.updates, [{ id: "a", folderId: "clients" }]);
    const many = planProjectMove(me, ["a", "b"], "clients", projects, folders);
    assert.deepEqual(many.ok && many.updates, [{ id: "a", folderId: "clients" }]);
    const out = planProjectMove(me, ["b", "c"], null, projects, folders);
    assert.deepEqual(out.ok && out.updates, [
      { id: "b", folderId: null },
      { id: "c", folderId: null },
    ]);
  });

  it("déduplique et accepte un projet déjà dans le dossier, sans rien écrire", () => {
    const same = planProjectMove(me, ["b", "b"], "clients", projects, folders);
    assert.deepEqual(same.ok && { ids: same.projectIds, writes: same.writes, updates: same.updates }, {
      ids: ["b"],
      writes: 0,
      updates: [],
    });
  });

  it("refuse une sélection vide, un projet absent, un autre compte ou un dossier illisible", () => {
    assert.equal(planProjectMove(me, [], "clients", projects, folders).ok, false);
    assert.equal((planProjectMove(me, ["absent"], "clients", projects, folders) as { error?: string }).error, "not_found");
    assert.equal((planProjectMove(me, ["eux"], "clients", projects, folders) as { error?: string }).error, "not_owner");
    assert.equal((planProjectMove(me, ["a", "eux"], "clients", projects, folders) as { error?: string }).error, "not_owner");
    assert.equal((planProjectMove(me, ["a"], "inconnu", projects, folders) as { error?: string }).error, "missing_parent");
    assert.equal((planProjectMove(me, ["a"], "secret", projects, folders) as { error?: string }).error, "not_owner");
  });

  it("refuse plus de 500 écritures et ne touche aucun autre champ", () => {
    const ids = Array.from({ length: MAX_TRANSACTION_WRITES + 1 }, (_, index) => `p${index}`);
    const many = ids.map((id) => project(id, null));
    const limited = planProjectMove(me, ids, "clients", many, folders);
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal("updates" in limited, false);

    const plan = planProjectMove(me, ["a"], "clients", projects, folders);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.deepEqual(Object.keys(plan.updates[0] ?? {}), ["id", "folderId"]);
  });
});

describe("création dans un dossier", () => {
  const folders = [folder("clients"), folder("secret", "autre")];

  it("omet le dossier pour un appel ancien, et l'écrit seulement s'il appartient au compte", () => {
    assert.deepEqual(planNewProjectFolder(me, undefined, folders), { ok: true, folderId: null });
    assert.deepEqual(planNewProjectFolder(me, null, folders), { ok: true, folderId: null });
    assert.deepEqual(planNewProjectFolder(me, "clients", folders), { ok: true, folderId: "clients" });
    assert.equal((planNewProjectFolder(me, "inconnu", folders) as { error?: string }).error, "missing_parent");
    assert.equal((planNewProjectFolder(me, "secret", folders) as { error?: string }).error, "not_owner");
  });
});
