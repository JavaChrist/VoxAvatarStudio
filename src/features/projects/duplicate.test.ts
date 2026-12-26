import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duplicateFields, duplicateTopic } from "./duplicate.ts";
import { LIMITS, type Project } from "./schema.ts";

const project = {
  id: "original",
  topic: "Un site lent",
  notes: "Ton direct",
  tone: "pedagogique",
  formats: ["9:16"],
  duration: "15-30",
  status: "rendered",
  script: { title: "Titre", scenes: [], totalWords: 0, estimatedSeconds: 0, targetSeconds: 25, model: "m", generatedAt: "x", usage: { inputTokens: 10, outputTokens: 20 } },
  voice: { storagePath: "projects/original/voice.mp3" },
  avatars: { "9:16": {} },
  inserts: { 0: {} },
  imports: {},
  appearance: { outfit: "polo-et-jean", pose: "standing" },
  partner: null,
  animationPrompt: "",
  showTitle: false,
  showCaptions: true,
  folderId: "dossier",
  favorite: true,
  archivedAt: "2026-12-01T00:00:00.000Z",
} as unknown as Project;

describe("copie d'un projet", () => {
  it("reprend le script et les réglages, sans média ni classement personnel", () => {
    const copy = duplicateFields(project);
    assert.equal(copy.status, "script_ready");
    assert.equal(copy.folderId, "dossier");
    assert.equal(copy.showTitle, false);
    for (const field of ["id", "voice", "avatars", "inserts", "imports", "renders", "favorite", "archivedAt"]) assert.equal(field in copy, false);
  });

  it("ne recompte pas les tokens déjà payés, et laisse l'original intact", () => {
    assert.equal("usage" in (duplicateFields(project).script as object), false);
    assert.ok(project.script?.usage);
  });

  it("sans script, la copie est un brouillon", () => {
    const copy = duplicateFields({ ...project, script: null, folderId: null });
    assert.equal(copy.status, "draft");
    assert.equal("script" in copy, false);
    assert.equal("folderId" in copy, false);
  });

  it("garde un titre valide", () => {
    assert.equal(duplicateTopic("Un site (copie)"), "Un site (copie)");
    assert.equal(duplicateTopic("a".repeat(LIMITS.topicMax)).length, LIMITS.topicMax);
  });
});
