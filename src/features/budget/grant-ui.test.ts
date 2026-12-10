import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const board = readFileSync(new URL("./ExpensesBoard.tsx", import.meta.url), "utf8");
const change = readFileSync(new URL("./BudgetChangeSummary.tsx", import.meta.url), "utf8");
const panel = readFileSync(new URL("./BudgetPanel.tsx", import.meta.url), "utf8");
const depenses = readFileSync(new URL("../../app/(studio)/depenses/page.tsx", import.meta.url), "utf8");
const projectPage = readFileSync(new URL("../../app/(studio)/projets/[id]/page.tsx", import.meta.url), "utf8");
const timeline = readFileSync(new URL("../montage/TimelineEditor.tsx", import.meta.url), "utf8");
const budgetServer = readFileSync(new URL("../../server/budget.ts", import.meta.url), "utf8");

describe("centralisation budgétaire Dépenses", () => {
  it("ouvre les demandes depuis la carte KPI et /depenses?demandes=1", () => {
    assert.match(depenses, /params\.demandes === "1"/);
    assert.match(board, /initialPending/);
    assert.match(board, /chooseView\(\{ kind: "pending" \}\)/);
    assert.match(board, /kpiCard\("Demandes en attente"/);
  });

  it("permet d'accorder, refuser et modifier le montant demandé", () => {
    assert.match(board, /decideRequest\(item, "accept"\)/);
    assert.match(board, /decideRequest\(item, "reject"\)/);
    assert.match(board, /Nouveau budget total accordé \(USD\)/);
    assert.match(change, /Budget actuel/);
    assert.match(change, /Augmentation souhaitée/);
    assert.match(change, /Nouveau budget total demandé/);
    assert.match(board, /amountUsd: granted/);
    assert.match(panel, /requestId: item\.id/);
    assert.match(panel, /amountUsd: granted/);
  });

  it("centralise Autoriser, Augmenter, Réduire et Suspendre dans Dépenses", () => {
    assert.match(board, /<BudgetPanel/);
    assert.match(panel, /grant\("authorize"\)/);
    assert.match(panel, /grant\("increase"\)/);
    assert.match(panel, /grant\("reduce"\)/);
    assert.match(panel, /grant\(budget\.status === "suspended" \? "resume" : "suspend"\)/);
    assert.match(panel, /budget\.status !== "unauthorized"/);
    assert.match(panel, /usdInputFromMicros/);
    assert.doesNotMatch(panel, /générations payantes/);
    assert.match(board, /loadBudgetDetails/);
    assert.match(board, />dépensé</);
    assert.match(board, /autorisé \{row\.envelope\.authorizedLabel\}/);
    assert.match(board, /FolderOpen/);
    assert.match(board, /border-accent/);
    assert.match(board, /ledgerLimit=20/);
    assert.match(panel, /historyOpen/);
    assert.match(panel, /aria-expanded=\{historyOpen\}/);
    assert.match(panel, /Charger 20 mouvements de plus/);
    assert.match(panel, /ledgerCursor/);
  });

  it("retire le panneau financier du Studio de montage", () => {
    assert.doesNotMatch(projectPage, /ProjectBudgetSection/);
    assert.doesNotMatch(timeline, /estimateMontageCostUsd|estimateExportCostUsd|formatUsd/);
    assert.doesNotMatch(timeline, /BudgetPanel/);
  });

  it("lit toutes les demandes Firestore avant d'écrire l'enveloppe", () => {
    const fn = budgetServer.slice(budgetServer.indexOf("export async function applyGrant"), budgetServer.indexOf("export async function rejectBudgetRequest"));
    const lastGet = fn.lastIndexOf("transaction.get");
    const firstSet = fn.indexOf("transaction.set");
    assert.ok(lastGet >= 0 && firstSet > lastGet);
    assert.doesNotMatch(fn.slice(firstSet), /transaction\.get/);
    assert.match(fn, /result\.deltaMicros/);
    assert.match(budgetServer, /not_an_increase/);
  });
});
