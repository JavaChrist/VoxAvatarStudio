import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyEnvelope,
  grantEnvelope,
  markHoldUncertain,
  releaseHold,
  reserveHold,
  settleHold,
  snapshotOf,
  suspendEnvelope,
} from "./engine.ts";
import { usdToMicros, type UsdMicros } from "./money.ts";
import { mustNotResubmit, runPaidFlow, skipHold, holdMarginBpsFor, type PaidPorts } from "./paid-flow.ts";
import type { BudgetHold, Envelope } from "./types.ts";

const usd = (value: number) => {
  const micros = usdToMicros(value);
  assert.ok(micros !== null);
  return micros;
};

function memoryPorts(start: Envelope) {
  let envelope = start;
  const holds: BudgetHold[] = [];
  const locks = new Map<string, string>();
  let submits = 0;
  const ports: PaidPorts = {
    async reserve(input) {
      const result = reserveHold(envelope, holds, {
        id: `h-${input.clientOperationId}`,
        operation: input.operation,
        estimateMicros: input.estimateMicros,
        clientOperationId: input.clientOperationId,
        holdMarginBps: input.holdMarginBps,
      });
      if (!result.ok) return result;
      envelope = result.envelope;
      const index = holds.findIndex((item) => item.id === result.hold.id);
      if (index >= 0) holds[index] = result.hold;
      else holds.push(result.hold);
      return { ok: true, hold: result.hold, replay: result.replay };
    },
    async settle(holdId, decision) {
      const applied =
        decision.kind === "settle"
          ? settleHold(envelope, holds, holdId, decision.actualMicros)
          : decision.kind === "release"
            ? releaseHold(envelope, holds, holdId)
            : markHoldUncertain(envelope, holds, holdId);
      if (!applied.ok) return applied;
      envelope = applied.envelope;
      const index = holds.findIndex((item) => item.id === holdId);
      if (index >= 0) holds[index] = applied.hold;
      return { ok: true };
    },
    async claimLock(operation, holdId, replay) {
      const current = locks.get(operation);
      if (current && current !== holdId && !replay) return { ok: false, error: "in_progress" };
      locks.set(operation, holdId);
      return { ok: true };
    },
    async releaseLock(operation, holdId) {
      if (locks.get(operation) === holdId) locks.delete(operation);
    },
  };
  return {
    ports,
    envelope: () => envelope,
    snapshot: () => snapshotOf(envelope),
    hold: (id: string) => holds.find((item) => item.id === id),
    bumpSubmit: () => {
      submits += 1;
    },
    submits: () => submits,
  };
}

function granted(amount: UsdMicros) {
  const result = grantEnvelope(emptyEnvelope(), amount);
  assert.ok(result.ok);
  return result.envelope;
}

describe("paid-flow", () => {
  it("refuse sans enveloppe active", async () => {
    const mem = memoryPorts(emptyEnvelope());
    const paid = await runPaidFlow({
      ports: mem.ports,
      envelope: emptyEnvelope(),
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "op-1",
      submit: async () => {
        mem.bumpSubmit();
        return { characters: 1000 };
      },
      actualMicros: () => usd(1),
    });
    assert.equal(paid.ok, false);
    if (paid.ok) return;
    assert.equal(paid.error, "unauthorized");
    assert.equal(mem.submits(), 0);
  });

  it("refuse un concurrent si le solde ne suffit plus", async () => {
    const mem = memoryPorts(granted(usd(5)));
    const first = await runPaidFlow({
      ports: mem.ports,
      envelope: granted(usd(5)),
      operation: "generate_voice",
      estimateMicros: usd(3),
      clientOperationId: "a",
      submit: async () => true,
      actualMicros: () => usd(3),
    });
    assert.equal(first.ok, true);
    const blocked = await runPaidFlow({
      ports: mem.ports,
      envelope: mem.envelope(),
      operation: "generate_voice",
      estimateMicros: usd(3),
      clientOperationId: "b",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(3),
    });
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.error, "insufficient");
    assert.equal(mem.submits(), 0);
  });

  it("ne relance pas un clientOperationId déjà settled", async () => {
    const envelope = granted(usd(10));
    const mem = memoryPorts(envelope);
    const first = await runPaidFlow({
      ports: mem.ports,
      envelope,
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "same",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(2),
    });
    assert.equal(first.ok, true);
    const replay = await runPaidFlow({
      ports: mem.ports,
      envelope: mem.envelope(),
      operation: "generate_voice",
      estimateMicros: usd(2),
      clientOperationId: "same",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(2),
    });
    assert.equal(replay.ok, false);
    if (replay.ok) return;
    assert.equal(replay.error, "already_completed");
    assert.equal(mem.submits(), 1);
  });

  it("libère si l'échec est avant soumission, et marque incertain après", async () => {
    const envelope = granted(usd(10));
    const before = memoryPorts(envelope);
    await assert.rejects(() =>
      runPaidFlow({
        ports: before.ports,
        envelope,
        operation: "generate_voice",
        estimateMicros: usd(1),
        clientOperationId: "pre",
        submit: async () => {
          throw new Error("validation");
        },
        actualMicros: () => usd(1),
      }),
    );
    assert.equal(before.snapshot().reservedMicros, 0);
    assert.equal(before.snapshot().uncertainMicros, 0);
    assert.equal(before.hold("h-pre")?.state, "released");

    const after = memoryPorts(granted(usd(10)));
    await assert.rejects(() =>
      runPaidFlow({
        ports: after.ports,
        envelope: granted(usd(10)),
        operation: "generate_voice",
        estimateMicros: usd(1),
        clientOperationId: "post",
        submit: async ({ markSubmitted }) => {
          markSubmitted();
          throw new Error("réseau après POST");
        },
        actualMicros: () => usd(1),
      }),
    );
    assert.equal(after.hold("h-post")?.state, "billing_unknown");
    assert.ok(after.snapshot().uncertainMicros > 0);
    assert.equal(mustNotResubmit("billing_unknown"), true);
  });

  it("impute un dépassement et bloque la suite", async () => {
    const mem = memoryPorts(granted(usd(2)));
    const paid = await runPaidFlow({
      ports: mem.ports,
      envelope: granted(usd(2)),
      operation: "generate_avatar_video",
      estimateMicros: usd(1),
      clientOperationId: "kling",
      submit: async () => true,
      actualMicros: () => usd(3),
    });
    assert.equal(paid.ok, true);
    assert.equal(mem.snapshot().status, "overdrawn");
    const next = await runPaidFlow({
      ports: mem.ports,
      envelope: mem.envelope(),
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "next",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(1),
    });
    assert.equal(next.ok, false);
    if (next.ok) return;
    assert.equal(next.error, "overdrawn");
    assert.equal(mem.submits(), 0);
  });

  it("applique 10 % de marge Kling même si l'enveloppe a holdMarginBps 0", () => {
    assert.equal(holdMarginBpsFor("generate_avatar_video", emptyEnvelope()), 1000);
    assert.equal(holdMarginBpsFor("generate_avatar_video:9:16", emptyEnvelope()), 1000);
    assert.equal(holdMarginBpsFor("generate_voice", emptyEnvelope()), 0);
  });

  it("refuse un budget suspendu sans soumettre", async () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(10));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const stopped = suspendEnvelope(granted.envelope);
    assert.ok(stopped.ok);
    if (!stopped.ok) return;
    const mem = memoryPorts(stopped.envelope);
    const paid = await runPaidFlow({
      ports: mem.ports,
      envelope: stopped.envelope,
      operation: "generate_voice",
      estimateMicros: usd(1),
      clientOperationId: "sus",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(1),
    });
    assert.equal(paid.ok, false);
    if (paid.ok) return;
    assert.equal(paid.error, "suspended");
    assert.equal(mem.submits(), 0);
  });

  it("ignore un second settle (webhook répété)", () => {
    const granted = grantEnvelope(emptyEnvelope(), usd(10));
    assert.ok(granted.ok);
    if (!granted.ok) return;
    const reserved = reserveHold(granted.envelope, [], {
      id: "h-wh",
      operation: "generate_avatar_video:9:16",
      estimateMicros: usd(1),
      clientOperationId: "wh",
      holdMarginBps: 1000,
    });
    assert.ok(reserved.ok);
    if (!reserved.ok) return;
    const first = settleHold(reserved.envelope, [reserved.hold], "h-wh", usd(1));
    assert.ok(first.ok);
    if (!first.ok) return;
    const second = settleHold(first.envelope, [first.hold], "h-wh", usd(1));
    assert.equal(second.ok, false);
    if (second.ok) return;
    assert.equal(second.error, "hold_closed");
    assert.equal(first.envelope.consumedMicros, usd(1));
  });

  it("saute la réserve pour un export à 0 USD", async () => {
    assert.equal(skipHold(0), true);
    const mem = memoryPorts(emptyEnvelope());
    const paid = await runPaidFlow({
      ports: mem.ports,
      envelope: emptyEnvelope(),
      operation: "start_export",
      estimateMicros: 0,
      clientOperationId: "exp",
      submit: async () => "ok",
      actualMicros: () => 0,
    });
    assert.equal(paid.ok, true);
    if (!paid.ok) return;
    assert.equal(paid.skippedHold, true);
    assert.equal(mem.snapshot().reservedMicros, 0);
  });

  it("verrou in_progress tant que le hold n'est pas soldé", async () => {
    const mem = memoryPorts(granted(usd(20)));
    const first = await runPaidFlow({
      ports: mem.ports,
      envelope: granted(usd(20)),
      operation: "generate_inserts",
      estimateMicros: usd(0.04),
      clientOperationId: "i1",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(0.04),
      settleMode: "deferred",
    });
    assert.equal(first.ok, true);
    if (first.ok) assert.equal(first.skippedHold, false);
    const second = await runPaidFlow({
      ports: mem.ports,
      envelope: granted(usd(20)),
      operation: "generate_inserts",
      estimateMicros: usd(0.04),
      clientOperationId: "i2",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => usd(0.04),
    });
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.error, "in_progress");
    assert.equal(mem.submits(), 1);
  });
  it("rend la réservation quand le verrou de l'opération est déjà pris", async () => {
    const mem = memoryPorts(granted(usd(5)));
    const operation = "generate_avatar_video:9:16#09:partner";
    const first = await runPaidFlow({
      ports: mem.ports,
      envelope: granted(usd(5)),
      operation,
      estimateMicros: usd(1),
      clientOperationId: "a",
      submit: async () => true,
      actualMicros: () => null,
      settleMode: "deferred",
    });
    assert.equal(first.ok, true);
    const reserved = mem.envelope().reservedMicros;
    const blocked = await runPaidFlow({
      ports: mem.ports,
      envelope: mem.envelope(),
      operation,
      estimateMicros: usd(1),
      clientOperationId: "b",
      submit: async () => {
        mem.bumpSubmit();
        return true;
      },
      actualMicros: () => null,
      settleMode: "deferred",
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error, "in_progress");
    assert.equal(mem.submits(), 0);
    assert.equal(mem.envelope().reservedMicros, reserved);
    assert.equal(mem.hold("h-b")?.state, "released");
  });
});
