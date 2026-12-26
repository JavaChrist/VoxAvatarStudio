import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MediaLibraryItem } from "../projects/media.ts";
import { avatarMeta, filterLibraryItems, groupAvatars, groupMediaLibrary, mediaMeta, mediaTitle } from "./library-groups.ts";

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

  it("réunit les formats d'un avatar par projet, montage courant d'abord, puis dans l'ordre reçu", () => {
    const avatar = (projectId: string, topic: string, format: string, patch: Partial<MediaLibraryItem> = {}) =>
      item({ id: `avatar:${projectId}:${format}`, category: "avatar", label: `Inès ${format} · ${topic}`, sourceProjectId: projectId, sourceProjectTopic: topic, clipTypes: ["video"], ...patch });
    const items = [
      avatar("p3", "Zoo", "9:16", { character: "Inès", durationSeconds: 12, createdAt: "2026-12-14T10:00:00.000Z" }),
      avatar("p3", "Zoo", "1:1"),
      avatar("p2", "Abeilles", "9:16", { archived: true }),
      avatar("p1", "Montage", "9:16"),
    ];
    const groups = groupAvatars(items, "p1");
    assert.deepEqual(groups.map((group) => [group.name, group.variants.length]), [["Montage", 1], ["Zoo", 2], ["Abeilles", 1]]);
    assert.equal(avatarMeta(groups[1]!), "Inès · 12 s · 14 déc. 2026");
    assert.equal(groups[2]!.archived, true);
    const found = filterLibraryItems(items, { query: "ines zoo", category: "avatar", origin: "all", currentProjectId: "p1" });
    assert.equal(found.length, 2);
  });

  it("ne répète pas le nom du projet dans son dossier", () => {
    const voice = item({ id: "v", category: "voice", label: "Voix", sourceProjectTopic: "Zoo", durationSeconds: 12 });
    assert.equal(mediaMeta(voice), "Zoo · 12 s");
    assert.equal(mediaMeta(voice, true), "12 s");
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
