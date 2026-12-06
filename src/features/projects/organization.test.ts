import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_FOLDER_DEPTH,
  canPlaceFolder,
  cleanFolderName,
  folderNameKey,
  hasSiblingName,
  planArchive,
  planFolderDeletion,
  readPlacement,
  type FolderNode,
} from "./organization.ts";

const parents = (folders: readonly FolderNode[]) => new Map(folders.map((folder) => [folder.id, folder.parentId]));

describe("lecture d'un projet d'avant les dossiers", () => {
  it("ne classe pas un document sans les champs nouveaux", () => {
    assert.deepEqual(readPlacement({ topic: "Ancien", status: "draft" }), {
      folderId: null,
      favorite: false,
      archivedAt: null,
    });
  });

  it("ignore un champ illisible sans le réécrire", () => {
    assert.deepEqual(readPlacement({ folderId: "", favorite: "oui", archivedAt: 0 }), {
      folderId: null,
      favorite: false,
      archivedAt: null,
    });
  });

  it("conserve le dossier quand le projet est archivé", () => {
    const placement = readPlacement({
      folderId: "dossierA",
      favorite: true,
      archivedAt: { toDate: () => new Date("2026-12-06T12:00:00.000Z") },
    });
    assert.equal(placement.folderId, "dossierA");
    assert.equal(placement.favorite, true);
    assert.equal(placement.archivedAt, "2026-12-06T12:00:00.000Z");
    assert.deepEqual(planArchive(placement, placement.archivedAt!), {
      folderId: "dossierA",
      favorite: true,
      archivedAt: placement.archivedAt,
    });
  });
});

describe("dossiers", () => {
  const tree: FolderNode[] = [
    { id: "racine", name: "Clients", parentId: null },
    { id: "enfant", name: "Été", parentId: "racine" },
  ];

  it("refuse un cycle et une profondeur au-delà de 8", () => {
    const map = parents(tree);
    assert.equal(canPlaceFolder("racine", "enfant", map).ok, false);
    assert.equal(canPlaceFolder("neuf", null, map).ok, true);

    const chain = new Map<string, string | null>();
    let previous: string | null = null;
    for (let level = 1; level <= MAX_FOLDER_DEPTH; level += 1) {
      const id = `n${level}`;
      chain.set(id, previous);
      previous = id;
    }
    const deepest = canPlaceFolder(null, `n${MAX_FOLDER_DEPTH}`, chain);
    assert.deepEqual(deepest, { ok: false, reason: "too_deep" });
    assert.equal(canPlaceFolder(null, `n${MAX_FOLDER_DEPTH - 1}`, chain).ok, true);
  });

  it("refuse deux noms équivalents sous le même parent", () => {
    assert.equal(folderNameKey("  Été  "), folderNameKey("ete"));
    assert.equal(hasSiblingName("ete", "racine", tree), true);
    assert.equal(hasSiblingName("Été", null, tree), false);
    assert.equal(hasSiblingName("Été", "racine", tree, "enfant"), false);
    assert.equal(cleanFolderName("  "), null);
    assert.equal(cleanFolderName("  Clients  "), "Clients");
  });

  it("rattache les contenus au parent et n'efface aucun projet", () => {
    const plan = planFolderDeletion(
      "racine",
      [...tree, { id: "petit", name: "Août", parentId: "enfant" }],
      [
        { id: "projetDirect", folderId: "racine" },
        { id: "projetEnfant", folderId: "enfant" },
        { id: "projetLibre", folderId: null },
      ],
    );
    assert.ok(plan);
    assert.equal(plan.deleteFolderId, "racine");
    assert.deepEqual(plan.updates, [
      { collection: "folders", id: "enfant", fields: { parentId: null } },
      { collection: "projects", id: "projetDirect", fields: { folderId: null } },
    ]);
    assert.equal(plan.updates.some((update) => update.id === "projetEnfant"), false);
    assert.equal(plan.updates.some((update) => update.id === "petit"), false);
  });
});
