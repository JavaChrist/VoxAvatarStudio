import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accountTotals,
  applyLedgerPrecedence,
  archiveHasMediaPaths,
  classifyAvatarCost,
  collectProjectExpenses,
  compactExpenseArchive,
  expenseYears,
  folderExpenseTotals,
  paginateIds,
  summarizeProjectExpenses,
} from "./history.ts";
import { estimateVoiceCostUsd } from "../projects/pricing.ts";
import { usdToMicros } from "./money.ts";
import type { ProjectCard } from "../projects/library.ts";

const avatar = (patch: Partial<Parameters<typeof classifyAvatarCost>[0]> = {}) => ({
  format: "9:16",
  state: "done",
  estimatedCostUsd: 1.334,
  costUsd: 1.15,
  durationSeconds: 10,
  submittedAt: "2025-06-01T00:00:00.000Z",
  completedAt: "2025-06-01T00:10:00.000Z",
  ...patch,
});

describe("provenance costUsd", () => {
  it("ne qualifie jamais costUsd de facture, même recoupé avec le tarif", () => {
    const classified = classifyAvatarCost(avatar());
    assert.equal(classified.chargeKind, "computed");
    assert.match(classified.provenance, /Pas une facture|pas une facture/i);
    assert.equal(classified.micros, usdToMicros(1.15));
  });

  it("marque inconnue une vidéo terminée sans durée", () => {
    const classified = classifyAvatarCost(avatar({ durationSeconds: null, costUsd: null }));
    assert.equal(classified.chargeKind, "unknown");
    assert.equal(classified.micros, null);
  });

  it("garde l'estimation tant que la génération tourne", () => {
    const classified = classifyAvatarCost(avatar({ state: "running", costUsd: null, durationSeconds: null }));
    assert.equal(classified.chargeKind, "estimated");
  });
});

describe("récupération historique", () => {
  it("calcule la voix avec la fonction Studio et laisse script et inserts inconnus", () => {
    const lines = collectProjectExpenses({
      id: "p1",
      topic: "Démo",
      createdAt: "2024-01-01T00:00:00.000Z",
      script: { generatedAt: "2024-01-02T00:00:00.000Z" },
      voice: { characters: 1000, generatedAt: "2024-01-03T00:00:00.000Z" },
      avatars: { "9:16": avatar() },
      inserts: { "0": { uploadedAt: "2024-01-04T00:00:00.000Z" } },
      renderLibrary: [{ state: "done", submittedAt: "2024-01-05T00:00:00.000Z", completedAt: "2024-01-05T01:00:00.000Z" }],
    });
    const voice = lines.find((item) => item.operation === "generate_voice");
    assert.equal(voice?.micros, usdToMicros(estimateVoiceCostUsd(1000)));
    assert.equal(voice?.chargeKind, "computed");
    assert.equal(lines.find((item) => item.operation === "generate_script")?.chargeKind, "unknown");
    assert.equal(lines.find((item) => item.operation === "generate_inserts")?.chargeKind, "unknown");
    assert.equal(lines.find((item) => item.operation === "start_export")?.chargeKind, "zero");
    assert.equal(lines.find((item) => item.operation === "start_export")?.micros, 0);
  });

  it("totalise par dossier sans seconde arborescence", () => {
    const summary = summarizeProjectExpenses({
      id: "p1",
      topic: "A",
      createdAt: "2026-01-01T00:00:00.000Z",
      script: null,
      voice: { characters: 1000, generatedAt: "2026-01-02T00:00:00.000Z" },
      avatars: {},
      inserts: {},
      renderLibrary: [],
    });
    const cards: ProjectCard[] = [
      {
        id: "p1",
        topic: "A",
        tone: "pedagogique",
        duration: "15-30",
        formats: ["9:16"],
        status: "voice_ready",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        folderId: "child",
        favorite: false,
        archivedAt: null,
        thumbnail: null,
        kind: null,
      },
    ];
    const totals = folderExpenseTotals(cards, new Map([["p1", summary]]), [
      { id: "root", parentId: null },
      { id: "child", parentId: "root" },
    ]);
    assert.equal(totals.get("child"), summary.computedMicros);
    assert.equal(totals.get("root"), summary.computedMicros);
  });

  it("page les identifiants et liste les années", () => {
    const page = paginateIds(["a", "b", "c"], 1, 2);
    assert.deepEqual(page.ids, ["a", "b"]);
    assert.equal(page.hasMore, true);
    const summary = summarizeProjectExpenses({
      id: "p1",
      topic: "A",
      createdAt: "2024-12-01T00:00:00.000Z",
      script: null,
      voice: { characters: 10, generatedAt: "2025-02-01T00:00:00.000Z" },
      avatars: {},
      inserts: {},
      renderLibrary: [],
    });
    assert.deepEqual(expenseYears([summary]), [2025]);
    const totals = accountTotals([summary]);
    assert.equal(totals.unknownCount, 0);
    assert.ok(totals.computedMicros > 0);
  });

  it("archive compacte sans chemins média et ne double pas un ledger futur", () => {
    const source = {
      id: "p1",
      topic: "Démo",
      createdAt: "2024-01-01T00:00:00.000Z",
      script: null,
      voice: { characters: 1000, generatedAt: "2024-01-03T00:00:00.000Z" },
      avatars: { "9:16": avatar() },
      inserts: {},
      renderLibrary: [],
    };
    const archive = compactExpenseArchive(source, "2026-12-10T00:00:00.000Z");
    assert.equal(archiveHasMediaPaths(archive), false);
    assert.equal(JSON.stringify(archive).includes("storagePath"), false);
    const reconstructed = collectProjectExpenses(source);
    const ledger = reconstructed.filter((item) => item.operation === "generate_avatar_video");
    const merged = applyLedgerPrecedence(reconstructed, ledger);
    assert.equal(merged.filter((item) => item.operation === "generate_avatar_video").length, 1);
    assert.ok(merged.some((item) => item.operation === "generate_voice"));
  });

  it("ignore les lignes antérieures à expensesClearedAt, y compris un ledger futur", () => {
    const source = {
      id: "p1",
      topic: "Démo",
      createdAt: "2024-01-01T00:00:00.000Z",
      script: null,
      voice: { characters: 1000, generatedAt: "2024-01-03T00:00:00.000Z" },
      avatars: { "9:16": avatar() },
      inserts: {},
      renderLibrary: [],
    };
    const clearedAt = "2026-01-01T00:00:00.000Z";
    assert.equal(summarizeProjectExpenses(source, clearedAt).lines.length, 0);
    const resumed = summarizeProjectExpenses(
      { ...source, voice: { characters: 500, generatedAt: "2026-06-01T00:00:00.000Z" } },
      clearedAt,
    );
    assert.equal(resumed.lines.length, 1);
    assert.equal(resumed.lines[0]?.operation, "generate_voice");
    const reconstructed = collectProjectExpenses(source);
    const resurrected = applyLedgerPrecedence(reconstructed, reconstructed, clearedAt);
    assert.equal(resurrected.length, 0);
  });
});
