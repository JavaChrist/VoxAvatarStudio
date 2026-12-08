import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MediaLibraryItem } from "../projects/media.ts";
import { filterLibraryItems, groupMediaLibrary, mediaTitle } from "./library-groups.ts";

const item = (patch: Partial<MediaLibraryItem> & Pick<MediaLibraryItem, "id" | "category" | "label">): MediaLibraryItem => ({
  clipTypes: [],
  presence: "declared",
  referenceStability: "distinct_path",
  timelineRoles: [],
  versionable: false,
  ...patch,
});

describe("bibliothèque par dossiers", () => {
  it("regroupe par projet, replie les bibliothèques, et ouvre le courant en tête", () => {
    const items: MediaLibraryItem[] = [
      item({ id: "a", category: "avatar", label: "Chris 9:16 · RideCloud", sourceProjectId: "p2", sourceProjectTopic: "Autre", clipTypes: ["video"] }),
      item({ id: "b", category: "render", label: "Rendu 9:16 · RideCloud", sourceProjectId: "p1", sourceProjectTopic: "RideCloud", clipTypes: ["video"], media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/renders/x.webm" }, transparent: true }),
      item({ id: "c", category: "voice", label: "Voix · RideCloud", sourceProjectId: "p1", sourceProjectTopic: "RideCloud", clipTypes: ["audio"] }),
      item({ id: "d", category: "music", label: "Bed", timelineRoles: ["soundtrack"] }),
      item({ id: "e", category: "background", label: "Mer", timelineRoles: ["sequence_background"] }),
    ];
    const folders = groupMediaLibrary(items, "p1");
    assert.equal(folders[0]?.kind, "renders");
    const project = folders.find((folder) => folder.kind === "project" && folder.current);
    assert.equal(project?.kind, "project");
    if (project?.kind === "project") {
      assert.equal(project.name, "RideCloud");
      assert.equal(project.buckets.renders.length, 1);
      assert.equal(project.buckets.audio.length, 1);
    }
    assert.equal(folders.some((folder) => folder.kind === "assets" && folder.id === "music"), true);
    assert.equal(mediaTitle(items[1]!), "Rendu final · WebM · transparent · 9:16");
  });

  it("filtre sans aplatir les dossiers vides du résultat", () => {
    const items: MediaLibraryItem[] = [
      item({ id: "a", category: "avatar", label: "Chris", sourceProjectId: "p1", sourceProjectTopic: "A", clipTypes: ["video"] }),
      item({ id: "b", category: "music", label: "Piano", timelineRoles: ["soundtrack"] }),
    ];
    const filtered = filterLibraryItems(items, { query: "piano", category: "all", origin: "all", currentProjectId: "p1" });
    assert.deepEqual(filtered.map((row) => row.id), ["b"]);
  });

  it("masque les imports du montage courant avec le filtre Autres projets", () => {
    const items: MediaLibraryItem[] = [
      item({
        id: "import:p1:1",
        category: "import",
        label: "voix.mp3",
        sourceProjectId: "p1",
        clipTypes: ["audio"],
      }),
      item({
        id: "import:p2:1",
        category: "import",
        label: "autre.mp3",
        sourceProjectId: "p2",
        clipTypes: ["audio"],
      }),
    ];
    const others = filterLibraryItems(items, { query: "", category: "all", origin: "others", currentProjectId: "p1" });
    assert.deepEqual(others.map((row) => row.id), ["import:p2:1"]);
    const folders = groupMediaLibrary(items, "p1");
    assert.equal(folders.some((folder) => folder.kind === "imports" && folder.items.some((row) => row.id === "import:p1:1")), true);
  });
});
