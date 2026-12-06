import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_TRANSACTION_WRITES, planProjectFlags, type PlacedProject } from "./organization.ts";

const project = (id: string, patch: Partial<PlacedProject> = {}): PlacedProject => ({
  id,
  folderId: "clients",
  ownerUid: "me",
  favorite: false,
  archivedAt: null,
  ...patch,
});

describe("favoris et archives", () => {
  const projects = [project("a"), project("b", { favorite: true }), project("c", { archivedAt: "2026-02-01T00:00:00.000Z" }), project("eux", { ownerUid: "autre" })];

  it("ajoute un favori et archive sans changer le dossier", () => {
    const favorite = planProjectFlags("me", ["a", "b"], { favorite: true }, projects);
    assert.deepEqual(favorite.ok && favorite.updates, [{ id: "a", favorite: true }]);
    const archived = planProjectFlags("me", ["a"], { archived: true }, projects);
    assert.equal(archived.ok, true);
    if (!archived.ok) return;
    assert.deepEqual(archived.updates, [{ id: "a", archived: true }]);
    assert.equal(JSON.stringify(archived.updates).includes("folderId"), false);
  });

  it("restaure et retire un favori", () => {
    const restored = planProjectFlags("me", ["c"], { archived: false }, projects);
    assert.deepEqual(restored.ok && restored.updates, [{ id: "c", archived: false }]);
    const cleared = planProjectFlags("me", ["b"], { favorite: false }, projects);
    assert.deepEqual(cleared.ok && cleared.updates, [{ id: "b", favorite: false }]);
  });

  it("refuse une sélection mixte, vide, ou trop grande, sans écriture partielle", () => {
    assert.equal((planProjectFlags("me", ["a", "eux"], { archived: true }, projects) as { error?: string }).error, "not_owner");
    assert.equal(planProjectFlags("me", [], { archived: true }, projects).ok, false);
    const ids = Array.from({ length: MAX_TRANSACTION_WRITES + 1 }, (_, index) => `p${index}`);
    const many = ids.map((id) => project(id));
    const limited = planProjectFlags("me", ids, { archived: true }, many);
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal("updates" in limited, false);
  });
});
