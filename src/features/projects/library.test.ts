import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { breadcrumb, directCounts, folderDropAllowed, projectsInView, selectionWithin, visibleProjects, type ProjectCard } from "./library.ts";

const card = (patch: Partial<ProjectCard> & Pick<ProjectCard, "id" | "topic">): ProjectCard => ({
  tone: "pedagogique",
  duration: "15-30",
  formats: ["9:16"],
  status: "draft",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  folderId: null,
  favorite: false,
  archivedAt: null,
  thumbnail: null,
  ...patch,
});

const projects = [
  card({ id: "ete", topic: "Été indien", folderId: "clients", favorite: true, createdAt: "2026-03-01T00:00:00.000Z" }),
  card({ id: "libre", topic: "Brouillon", status: "script_ready" }),
  card({ id: "vieux", topic: "Archive", folderId: "clients", archivedAt: "2026-02-01T00:00:00.000Z", status: "rendered" }),
];

describe("vues, recherche et compteurs", () => {
  it("range les projets sans dossier dans Non classés et sort les archives des vues actives", () => {
    assert.deepEqual(projectsInView(projects, { kind: "all" }).map((item) => item.id), ["ete", "libre"]);
    assert.deepEqual(projectsInView(projects, { kind: "unsorted" }).map((item) => item.id), ["libre"]);
    assert.deepEqual(projectsInView(projects, { kind: "favorites" }).map((item) => item.id), ["ete"]);
    assert.deepEqual(projectsInView(projects, { kind: "archives" }).map((item) => item.id), ["vieux"]);
    assert.deepEqual(projectsInView(projects, { kind: "folder", id: "clients" }).map((item) => item.id), ["ete"]);
  });

  it("trouve un sujet malgré les accents et filtre le statut", () => {
    const found = visibleProjects(projects, { kind: "all" }, "ete", "all", "topic", "asc");
    assert.deepEqual(found.map((item) => item.id), ["ete"]);
    const ready = visibleProjects(projects, { kind: "all" }, "", "script_ready", "topic", "asc");
    assert.deepEqual(ready.map((item) => item.id), ["libre"]);
  });

  it("compte seulement les projets directs non archivés", () => {
    assert.equal(directCounts(projects).get("clients"), 1);
  });

  it("trie par date et limite la sélection aux lignes visibles", () => {
    const sorted = visibleProjects(projects, { kind: "all" }, "", "all", "createdAt", "desc");
    assert.deepEqual(sorted.map((item) => item.id), ["ete", "libre"]);
    assert.deepEqual(selectionWithin(["ete", "vieux"], ["ete", "libre"], "libre"), ["ete", "libre"]);
  });

  it("refuse de déposer un dossier sur lui-même ou sur son descendant, et accepte la racine", () => {
    const folders = [
      { id: "racine", parentId: null },
      { id: "enfant", parentId: "racine" },
    ];
    assert.equal(folderDropAllowed("racine", "enfant", folders), false);
    assert.equal(folderDropAllowed("racine", "racine", folders), false);
    assert.equal(folderDropAllowed("enfant", null, folders), true);
  });

  it("construit le fil d'Ariane de la racine vers le dossier", () => {
    assert.deepEqual(
      breadcrumb("enfant", [
        { id: "racine", name: "Clients", parentId: null },
        { id: "enfant", name: "Été", parentId: "racine" },
      ]).map((item) => item.name),
      ["Clients", "Été"],
    );
  });
});
