/**
 * Orchestration d'une opération payante (Studio et MCP).
 * Aucun fournisseur ici : les ports sont injectés. Testers = mémoire ; serveur = Firestore.
 */
import { applyBps, isUsdMicros, type UsdMicros } from "./money.ts";
import { canLaunchSpend, deriveStatus } from "./engine.ts";
import type { BudgetHold, Envelope, HoldState } from "./types.ts";
import { KLING_DEFAULT_HOLD_MARGIN_BPS } from "../projects/pricing.ts";

export const SPEND_ERROR_STATUS: Record<string, number> = {
  unauthorized: 409,
  insufficient: 409,
  suspended: 409,
  overdrawn: 409,
  exhausted: 409,
  invalid_amount: 400,
  ambiguous: 409,
  in_progress: 409,
  not_found: 404,
  already_completed: 409,
  billing_unknown: 409,
  hold_missing: 409,
  hold_closed: 409,
};

export type PaidDecision = { kind: "settle"; actualMicros: UsdMicros } | { kind: "release" } | { kind: "uncertain" };

export interface PaidPorts {
  reserve: (input: {
    operation: string;
    estimateMicros: UsdMicros;
    clientOperationId: string;
    holdMarginBps: number;
  }) => Promise<{ ok: true; hold: BudgetHold; replay: boolean } | { ok: false; error: string }>;
  settle: (holdId: string, decision: PaidDecision, reason: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Verrou Firestore : un hold `reserved` en cours pour cette opération. */
  claimLock: (operation: string, holdId: string, replay: boolean) => Promise<{ ok: true } | { ok: false; error: "in_progress" }>;
  releaseLock: (operation: string, holdId: string) => Promise<void>;
}

export function holdMarginBpsFor(operation: string, envelope: Pick<Envelope, "holdMarginBps">): number {
  if (operation === "generate_avatar_video" || operation.startsWith("generate_avatar_video:")) {
    return Math.max(envelope.holdMarginBps, KLING_DEFAULT_HOLD_MARGIN_BPS);
  }
  return envelope.holdMarginBps;
}

export function skipHold(estimateMicros: UsdMicros): boolean {
  return estimateMicros === 0;
}

export function mustNotResubmit(state: HoldState): boolean {
  return state === "settled" || state === "released" || state === "billing_unknown";
}

export type PaidOk<T> = { ok: true; result: T; holdId: string; replay: boolean; skippedHold: boolean };
export type PaidErr = { ok: false; error: string; status: number };

export async function runPaidFlow<T>(input: {
  ports: PaidPorts;
  envelope: Envelope;
  operation: string;
  estimateMicros: UsdMicros;
  clientOperationId: string;
  submit: (ctl: { markSubmitted: () => void; holdId: string }) => Promise<T>;
  actualMicros: (result: T) => UsdMicros | null;
  settleMode?: "immediate" | "deferred";
}): Promise<PaidOk<T> | PaidErr> {
  if (!skipHold(input.estimateMicros) && !canLaunchSpend(input.envelope)) {
    const derived = deriveStatus(input.envelope);
    return { ok: false, error: derived, status: SPEND_ERROR_STATUS[derived] ?? 409 };
  }

  if (skipHold(input.estimateMicros)) {
    const result = await input.submit({ markSubmitted: () => undefined, holdId: "" });
    return { ok: true, result, holdId: "", replay: false, skippedHold: true };
  }

  if (!isUsdMicros(input.estimateMicros) || input.estimateMicros <= 0) {
    return { ok: false, error: "invalid_amount", status: 400 };
  }

  const holdMarginBps = holdMarginBpsFor(input.operation, input.envelope);
  const reserved = await input.ports.reserve({
    operation: input.operation,
    estimateMicros: input.estimateMicros,
    clientOperationId: input.clientOperationId,
    holdMarginBps,
  });
  if (!reserved.ok) {
    return { ok: false, error: reserved.error, status: SPEND_ERROR_STATUS[reserved.error] ?? 409 };
  }

  if (reserved.replay && mustNotResubmit(reserved.hold.state)) {
    return {
      ok: false,
      error: reserved.hold.state === "billing_unknown" ? "billing_unknown" : "already_completed",
      status: 409,
    };
  }

  const locked = await input.ports.claimLock(input.operation, reserved.hold.id, reserved.replay);
  if (!locked.ok) {
    // La réservation qu'on vient de poser ne servira pas : on la rend tout de suite, sinon l'enveloppe la garde pour rien.
    if (!reserved.replay) await input.ports.settle(reserved.hold.id, { kind: "release" }, "lock_busy");
    return { ok: false, error: "in_progress", status: 409 };
  }

  let submitted = false;
  try {
    const result = await input.submit({
      markSubmitted: () => {
        submitted = true;
      },
      holdId: reserved.hold.id,
    });
    if (input.settleMode === "deferred") {
      return { ok: true, result, holdId: reserved.hold.id, replay: reserved.replay, skippedHold: false };
    }
    const actual = input.actualMicros(result);
    const decision: PaidDecision = actual == null ? { kind: "uncertain" } : { kind: "settle", actualMicros: actual };
    const settled = await input.ports.settle(reserved.hold.id, decision, actual == null ? "actual_unknown" : input.operation);
    if (!settled.ok) {
      await input.ports.settle(reserved.hold.id, { kind: "uncertain" }, "settle_failed");
    }
    await input.ports.releaseLock(input.operation, reserved.hold.id);
    return { ok: true, result, holdId: reserved.hold.id, replay: reserved.replay, skippedHold: false };
  } catch (error) {
    const decision: PaidDecision = submitted ? { kind: "uncertain" } : { kind: "release" };
    await input.ports.settle(reserved.hold.id, decision, submitted ? "submit_uncertain" : "submit_failed");
    await input.ports.releaseLock(input.operation, reserved.hold.id);
    throw error;
  }
}

export function applyConservativeHold(estimateMicros: UsdMicros, holdMarginBps: number): UsdMicros {
  return applyBps(estimateMicros, holdMarginBps);
}
