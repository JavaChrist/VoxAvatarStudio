import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantErrorMessage } from "./grant-messages.ts";
import { presentBudgetChange } from "./present.ts";
import { assertsSameOwner, budgetRequestDocId, isBudgetGrantor } from "./grantor.ts";
import { formatUsd, MAX_ENVELOPE_MICROS, parseUsdAmount, usdToMicros } from "./money.ts";

describe("grantor budgétaire", () => {
  it("n'accepte qu'un uid identique au grantor configuré", () => {
    assert.equal(isBudgetGrantor("christian-uid", "christian-uid"), true);
    assert.equal(isBudgetGrantor("leo-uid", "christian-uid"), false);
    assert.equal(isBudgetGrantor("christian-uid", ""), false);
    assert.equal(isBudgetGrantor("christian-uid", undefined), false);
    assert.equal(isBudgetGrantor("", "christian-uid"), false);
  });

  it("isole les demandes par ownerUid dans l'identifiant d'idempotence", () => {
    const a = budgetRequestDocId("owner-a", "proj1", "op-12345");
    const b = budgetRequestDocId("owner-b", "proj1", "op-12345");
    const replay = budgetRequestDocId("owner-a", "proj1", "op-12345");
    assert.equal(a, replay);
    assert.notEqual(a, b);
    assert.equal(assertsSameOwner("owner-a", "owner-a"), true);
    assert.equal(assertsSameOwner("owner-a", "owner-b"), false);
  });

  it("explique chaque refus d'enveloppe sans message générique", () => {
    assert.match(grantErrorMessage("unauthorized"), /Aucune enveloppe/);
    assert.match(grantErrorMessage("already_authorized"), /hausse/);
    assert.match(grantErrorMessage("invalid_amount"), /4\.404/);
    assert.match(grantErrorMessage("not_an_increase"), /nouveau budget total/);
    assert.match(grantErrorMessage("not_a_reduce"), /inférieur/);
    assert.match(grantErrorMessage("inconnue"), /inconnue/);
    const change = presentBudgetChange(4_404_000, 8_000_000);
    assert.equal(change.currentAuthorizedLabel, formatUsd(4_404_000));
    assert.equal(change.requestedTotalLabel, formatUsd(8_000_000));
    assert.equal(change.desiredIncreaseLabel, formatUsd(3_596_000));
  });
});

describe("limites numériques", () => {
  it("refuse un montant au-delà du plafond 1 000 000 USD", () => {
    assert.equal(usdToMicros(1_000_001), null);
    assert.equal(parseUsdAmount("1000001"), null);
    assert.equal(usdToMicros(1_000_000), MAX_ENVELOPE_MICROS);
    assert.equal(parseUsdAmount("-1"), null);
    assert.equal(parseUsdAmount("0"), 0);
  });
});
