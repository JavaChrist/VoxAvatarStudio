import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  availableMicros,
  canLaunchSpend,
  deriveStatus,
  emptyEnvelope,
  grantEnvelope,
  increaseEnvelope,
  markHoldUncertain,
  reduceEnvelope,
  regularizeHold,
  releaseHold,
  reserveHold,
  resumeEnvelope,
  settleHold,
  snapshotOf,
  suspendEnvelope,
} from "./engine.ts";
import { usdToMicros } from "./money.ts";

const usd = (value: number) => {
  const micros = usdToMicros(value);
  assert.ok(micros !== null);
  return micros;
};

describe("moteur budgétaire", () => {
  it("laisse un projet sans enveloppe unauthorized, sans autorisation implicite", () => {
    const envelope = emptyEnvelope();
    assert.equal(deriveStatus(envelope), "unauthorized");
    assert.equal(availableMicros(envelope), 0);
    assert.equal(canLaunchSpend(envelope), false);
  });

  it("autorise une enveloppe puis calcule le disponible", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(10));
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    assert.equal(deriveStatus(granted.envelope), "active");
    assert.equal(snapshotOf(granted.envelope).availableMicros, usd(10));
  });

  it("refuse augmenter, réduire, suspendre et reprendre sans enveloppe autorisée", () => {
    const empty = emptyEnvelope();
    assert.equal(increaseEnvelope(empty, usd(1)).ok, false);
    assert.equal(reduceEnvelope(empty, usd(1)).ok, false);
    assert.equal(suspendEnvelope(empty).ok, false);
    assert.equal(resumeEnvelope(empty).ok, false);
    assert.deepEqual(increaseEnvelope(empty, usd(1)), { ok: false, error: "unauthorized" });
  });

  it("accorde 4.404 USD puis un nouveau total 8 USD, sans additionner", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(4.404));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    assert.equal(granted.envelope.authorizedMicros, 4_404_000);
    assert.equal(grantEnvelope(granted.envelope, usd(1)).ok, false);
    const askedSix = increaseEnvelope(granted.envelope, usd(6));
    assert.ok(askedSix.ok);
    if (!askedSix.ok) return;
    assert.equal(askedSix.envelope.authorizedMicros, usd(6));
    assert.equal(askedSix.deltaMicros, usd(6) - 4_404_000);
    const grantedEight = increaseEnvelope(granted.envelope, usd(8));
    assert.ok(grantedEight.ok);
    if (!grantedEight.ok) return;
    assert.equal(grantedEight.envelope.authorizedMicros, usd(8));
    assert.equal(grantedEight.deltaMicros, usd(8) - 4_404_000);
    assert.notEqual(grantedEight.envelope.authorizedMicros, 12_404_000);
    assert.equal(increaseEnvelope(grantedEight.envelope, usd(8)).ok, false);
  });

  it("refuse une seconde autorisation initiale (augmenter à part)", () => {
    const first = grantEnvelope(emptyEnvelope(), usd(5));
    assert.ok(first.ok);
    if (!first.ok) return;
    assert.equal(grantEnvelope(first.envelope, usd(1)).ok, false);
    const up = increaseEnvelope(first.envelope, usd(7));
    assert.ok(up.ok);
    if (!up.ok) return;
    assert.equal(up.envelope.authorizedMicros, usd(7));
    assert.equal(up.deltaMicros, usd(2));
  });

  it("refuse une réserve par un statut unauthorized (assistant ne s'autorise pas)", () => {
    const reserved = reserveHold(emptyEnvelope(), [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "op-1",
    });
    assert.deepEqual(reserved, { ok: false, error: "unauthorized" });
  });

  it("réserve atomiquement et refuse un concurrent si le solde ne suffit plus", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(5));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const first = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(3),
      clientOperationId: "a",
    });
    assert.ok(first.ok);
    if (!first.ok) return;
    const second = reserveHold(first.envelope, [first.hold], {
      id: "h2",
      operation: "generate_voice",
      estimateMicros: usd(3),
      clientOperationId: "b",
    });
    assert.deepEqual(second, { ok: false, error: "insufficient" });
    assert.equal(first.envelope.reservedMicros, usd(3));
    assert.equal(availableMicros(first.envelope), usd(2));
  });

  it("rejoue une réserve idempotente et refuse une empreinte différente", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(8));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const first = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "same",
    });
    assert.ok(first.ok && !first.replay);
    if (!first.ok) return;
    const replay = reserveHold(first.envelope, [first.hold], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "same",
    });
    assert.ok(replay.ok && replay.replay);
    const clash = reserveHold(first.envelope, [first.hold], {
      id: "h9",
      operation: "generate_voice",
      estimateMicros: usd(3),
      clientOperationId: "same",
    });
    assert.deepEqual(clash, { ok: false, error: "ambiguous" });
  });

  it("régularise un coût réel inférieur ou égal à la réserve", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(10));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(4),
      clientOperationId: "c",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const settled = settleHold(reserved.envelope, [reserved.hold], "h1", usd(3));
    assert.ok(settled.ok);
    if (!settled.ok) return;
    assert.equal(settled.envelope.consumedMicros, usd(3));
    assert.equal(settled.envelope.reservedMicros, 0);
    assert.equal(settled.overdraft, 0);
    assert.equal(deriveStatus(settled.envelope), "active");
  });

  it("enregistre un dépassement sans casser la comptabilité", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(5));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_avatar_video",
      estimateMicros: usd(4),
      clientOperationId: "d",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const settled = settleHold(reserved.envelope, [reserved.hold], "h1", usd(7));
    assert.ok(settled.ok);
    if (!settled.ok) return;
    assert.equal(settled.envelope.consumedMicros, usd(7));
    assert.equal(settled.envelope.overdraftMicros, usd(3));
    assert.equal(deriveStatus(settled.envelope), "overdrawn");
    assert.equal(canLaunchSpend(settled.envelope), false);
    assert.equal(settled.envelope.consumedMicros + settled.envelope.reservedMicros, usd(7));
  });

  it("ne libère pas une facturation inconnue", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(6));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "e",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const unknown = markHoldUncertain(reserved.envelope, [reserved.hold], "h1");
    assert.ok(unknown.ok);
    if (!unknown.ok) return;
    assert.equal(unknown.envelope.uncertainMicros, usd(2));
    assert.equal(unknown.envelope.reservedMicros, 0);
    assert.deepEqual(releaseHold(unknown.envelope, [unknown.hold], "h1"), { ok: false, error: "billing_unknown" });
    const freed = regularizeHold(unknown.envelope, [unknown.hold], "h1", { kind: "release" });
    assert.ok(freed.ok);
    if (!freed.ok) return;
    assert.equal(freed.envelope.uncertainMicros, 0);
    assert.equal(freed.envelope.consumedMicros, 0);
  });

  it("impute une facture inconnue puis bloque si overdrawn", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(2));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "f",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const unknown = markHoldUncertain(reserved.envelope, [reserved.hold], "h1");
    assert.ok(unknown.ok);
    if (!unknown.ok) return;
    const imputed = regularizeHold(unknown.envelope, [unknown.hold], "h1", { kind: "impute", actualMicros: usd(5) });
    assert.ok(imputed.ok);
    if (!imputed.ok) return;
    assert.equal(imputed.envelope.consumedMicros, usd(5));
    assert.equal(deriveStatus(imputed.envelope), "overdrawn");
  });

  it("suspend et bloque les dépenses, reprend ensuite", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(4));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const stopped = suspendEnvelope(granted.envelope);
    assert.ok(stopped.ok);
    if (!stopped.ok) return;
    assert.equal(deriveStatus(stopped.envelope), "suspended");
    const blocked = reserveHold(stopped.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "g",
    });
    assert.deepEqual(blocked, { ok: false, error: "suspended" });
    const resumed = resumeEnvelope(stopped.envelope);
    assert.ok(resumed.ok);
    if (!resumed.ok) return;
    assert.equal(deriveStatus(resumed.envelope), "active");
  });

  it("refuse de réduire sous le consommé et les réserves", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(10));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(4),
      clientOperationId: "h",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    assert.equal(reduceEnvelope(reserved.envelope, usd(3)).ok, false);
    assert.deepEqual(reduceEnvelope(reserved.envelope, usd(10)), { ok: false, error: "not_a_reduce" });
    const reduced = reduceEnvelope(reserved.envelope, usd(5));
    assert.ok(reduced.ok);
    if (!reduced.ok) return;
    assert.equal(reduced.envelope.authorizedMicros, usd(5));
    assert.equal(reduced.deltaMicros, usd(5));
  });

  it("libère une réserve justifiée (échec avant soumission)", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(3));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "i",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const freed = releaseHold(reserved.envelope, [reserved.hold], "h1");
    assert.ok(freed.ok);
    if (!freed.ok) return;
    assert.equal(freed.envelope.reservedMicros, 0);
    assert.equal(freed.envelope.consumedMicros, 0);
    assert.equal(deriveStatus(freed.envelope), "active");
  });

  it("marque exhausted quand le disponible est nul", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(2));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h1",
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "j",
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const settled = settleHold(reserved.envelope, [reserved.hold], "h1", usd(2));
    assert.ok(settled.ok);
    if (!settled.ok) return;
    assert.equal(deriveStatus(settled.envelope), "exhausted");
  });
});
