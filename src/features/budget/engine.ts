import { applyBps, DEFAULT_FORECAST_MARGIN_BPS, DEFAULT_HOLD_MARGIN_BPS, isUsdMicros, type UsdMicros } from "./money.ts";
import type { BudgetHold, BudgetSnapshot, BudgetStatus, Envelope, EngineResult } from "./types.ts";

export function emptyEnvelope(): Envelope {
  return {
    authorizedMicros: 0,
    consumedMicros: 0,
    reservedMicros: 0,
    uncertainMicros: 0,
    overdraftMicros: 0,
    suspended: false,
    grantedOnce: false,
    forecastMarginBps: DEFAULT_FORECAST_MARGIN_BPS,
    holdMarginBps: DEFAULT_HOLD_MARGIN_BPS,
  };
}

export function availableMicros(envelope: Envelope): UsdMicros {
  return (
    envelope.authorizedMicros - envelope.consumedMicros - envelope.reservedMicros - envelope.uncertainMicros
  );
}

export function deriveStatus(envelope: Envelope): BudgetStatus {
  if (!envelope.grantedOnce) return "unauthorized";
  if (envelope.suspended) return "suspended";
  if (envelope.overdraftMicros > 0) return "overdrawn";
  if (availableMicros(envelope) <= 0) return "exhausted";
  return "active";
}

export function snapshotOf(envelope: Envelope): BudgetSnapshot {
  return {
    currency: "USD",
    status: deriveStatus(envelope),
    authorizedMicros: envelope.authorizedMicros,
    consumedMicros: envelope.consumedMicros,
    reservedMicros: envelope.reservedMicros,
    uncertainMicros: envelope.uncertainMicros,
    overdraftMicros: envelope.overdraftMicros,
    availableMicros: availableMicros(envelope),
    forecastMarginBps: envelope.forecastMarginBps,
    holdMarginBps: envelope.holdMarginBps,
  };
}

export function canLaunchSpend(envelope: Envelope): boolean {
  return deriveStatus(envelope) === "active";
}

function clone(envelope: Envelope): Envelope {
  return { ...envelope };
}

function amountOrErr(amount: UsdMicros): { ok: true } | { ok: false; error: "invalid_amount" } {
  if (!isUsdMicros(amount) || amount <= 0) return { ok: false, error: "invalid_amount" };
  return { ok: true };
}

export function grantEnvelope(envelope: Envelope, amount: UsdMicros): EngineResult<{ envelope: Envelope }> {
  const check = amountOrErr(amount);
  if (!check.ok) return check;
  if (envelope.grantedOnce) return { ok: false, error: "already_authorized" };
  const next = clone(envelope);
  next.authorizedMicros = amount;
  next.grantedOnce = true;
  return { ok: true, envelope: next };
}

export function committedMicros(envelope: Envelope): UsdMicros {
  return envelope.consumedMicros + envelope.reservedMicros + envelope.uncertainMicros;
}

/** `newTotal` = nouveau budget total autorisé, jamais un delta à additionner. */
export function increaseEnvelope(envelope: Envelope, newTotal: UsdMicros): EngineResult<{ envelope: Envelope; deltaMicros: UsdMicros }> {
  const check = amountOrErr(newTotal);
  if (!check.ok) return check;
  if (!envelope.grantedOnce) return { ok: false, error: "unauthorized" };
  if (newTotal <= envelope.authorizedMicros) return { ok: false, error: "not_an_increase" };
  const next = clone(envelope);
  const deltaMicros = newTotal - envelope.authorizedMicros;
  next.authorizedMicros = newTotal;
  return { ok: true, envelope: next, deltaMicros };
}

/** `newTotal` = nouveau budget total autorisé. Doit rester ≥ consommé + réservé + incertain. */
export function reduceEnvelope(envelope: Envelope, newTotal: UsdMicros): EngineResult<{ envelope: Envelope; deltaMicros: UsdMicros }> {
  if (!isUsdMicros(newTotal)) return { ok: false, error: "invalid_amount" };
  if (!envelope.grantedOnce) return { ok: false, error: "unauthorized" };
  if (newTotal >= envelope.authorizedMicros) return { ok: false, error: "not_a_reduce" };
  if (newTotal < committedMicros(envelope)) return { ok: false, error: "reduce_below_committed" };
  const next = clone(envelope);
  const deltaMicros = envelope.authorizedMicros - newTotal;
  next.authorizedMicros = newTotal;
  return { ok: true, envelope: next, deltaMicros };
}

export function suspendEnvelope(envelope: Envelope): EngineResult<{ envelope: Envelope }> {
  if (!envelope.grantedOnce) return { ok: false, error: "unauthorized" };
  return { ok: true, envelope: { ...envelope, suspended: true } };
}

export function resumeEnvelope(envelope: Envelope): EngineResult<{ envelope: Envelope }> {
  if (!envelope.grantedOnce) return { ok: false, error: "unauthorized" };
  return { ok: true, envelope: { ...envelope, suspended: false } };
}

export function holdAmount(estimate: UsdMicros, holdMarginBps: number): UsdMicros {
  return applyBps(estimate, holdMarginBps);
}

export function reserveHold(
  envelope: Envelope,
  holds: readonly BudgetHold[],
  input: { id: string; operation: string; estimateMicros: UsdMicros; clientOperationId: string; holdMarginBps?: number },
): EngineResult<{ envelope: Envelope; hold: BudgetHold; replay: boolean }> {
  const marginBps = Number.isInteger(input.holdMarginBps) ? input.holdMarginBps! : envelope.holdMarginBps;
  const existing = holds.find((hold) => hold.clientOperationId === input.clientOperationId);
  if (existing) {
    if (existing.estimatedMicros !== holdAmount(input.estimateMicros, marginBps) || existing.operation !== input.operation) {
      return { ok: false, error: "ambiguous" };
    }
    return { ok: true, envelope, hold: existing, replay: true };
  }
  const check = amountOrErr(input.estimateMicros);
  if (!check.ok) return check;
  const status = deriveStatus(envelope);
  if (status === "unauthorized") return { ok: false, error: "unauthorized" };
  if (status === "suspended") return { ok: false, error: "suspended" };
  if (status === "overdrawn") return { ok: false, error: "overdrawn" };
  if (status === "exhausted") return { ok: false, error: "exhausted" };
  const reserved = holdAmount(input.estimateMicros, marginBps);
  if (availableMicros(envelope) < reserved) return { ok: false, error: "insufficient" };
  const hold: BudgetHold = {
    id: input.id,
    operation: input.operation,
    estimatedMicros: reserved,
    actualMicros: null,
    state: "reserved",
    clientOperationId: input.clientOperationId,
  };
  const next = clone(envelope);
  next.reservedMicros += reserved;
  return { ok: true, envelope: next, hold, replay: false };
}

function openHold(holds: readonly BudgetHold[], holdId: string): EngineResult<{ hold: BudgetHold }> {
  const hold = holds.find((item) => item.id === holdId);
  if (!hold) return { ok: false, error: "hold_missing" };
  if (hold.state === "settled" || hold.state === "released") return { ok: false, error: "hold_closed" };
  return { ok: true, hold };
}

export function settleHold(
  envelope: Envelope,
  holds: readonly BudgetHold[],
  holdId: string,
  actualMicros: UsdMicros,
): EngineResult<{ envelope: Envelope; hold: BudgetHold; overdraft: UsdMicros }> {
  const found = openHold(holds, holdId);
  if (!found.ok) return found;
  if (found.hold.state === "billing_unknown") return { ok: false, error: "billing_unknown" };
  if (!isUsdMicros(actualMicros)) return { ok: false, error: "invalid_amount" };
  const next = clone(envelope);
  next.reservedMicros -= found.hold.estimatedMicros;
  next.consumedMicros += actualMicros;
  let overdraft: UsdMicros = 0;
  if (actualMicros > found.hold.estimatedMicros) {
    overdraft = actualMicros - found.hold.estimatedMicros;
    next.overdraftMicros += overdraft;
  }
  const hold: BudgetHold = { ...found.hold, state: "settled", actualMicros };
  return { ok: true, envelope: next, hold, overdraft };
}

/** Échec justifié non facturé : libère la réserve. Interdit si la facturation est incertaine. */
export function releaseHold(
  envelope: Envelope,
  holds: readonly BudgetHold[],
  holdId: string,
): EngineResult<{ envelope: Envelope; hold: BudgetHold }> {
  const found = openHold(holds, holdId);
  if (!found.ok) return found;
  if (found.hold.state === "billing_unknown") return { ok: false, error: "billing_unknown" };
  const next = clone(envelope);
  next.reservedMicros -= found.hold.estimatedMicros;
  const hold: BudgetHold = { ...found.hold, state: "released" };
  return { ok: true, envelope: next, hold };
}

/** Pas de preuve de gratuité : la réserve devient incertaine, jamais libérée automatiquement. */
export function markHoldUncertain(
  envelope: Envelope,
  holds: readonly BudgetHold[],
  holdId: string,
): EngineResult<{ envelope: Envelope; hold: BudgetHold }> {
  const found = openHold(holds, holdId);
  if (!found.ok) return found;
  if (found.hold.state === "billing_unknown") {
    return { ok: true, envelope, hold: found.hold };
  }
  const next = clone(envelope);
  next.reservedMicros -= found.hold.estimatedMicros;
  next.uncertainMicros += found.hold.estimatedMicros;
  const hold: BudgetHold = { ...found.hold, state: "billing_unknown" };
  return { ok: true, envelope: next, hold };
}

/** Grantor : imputer un montant réel sur une ligne incertaine, ou la libérer avec preuve. */
export function regularizeHold(
  envelope: Envelope,
  holds: readonly BudgetHold[],
  holdId: string,
  decision: { kind: "impute"; actualMicros: UsdMicros } | { kind: "release" },
): EngineResult<{ envelope: Envelope; hold: BudgetHold }> {
  const hold = holds.find((item) => item.id === holdId);
  if (!hold) return { ok: false, error: "hold_missing" };
  if (hold.state !== "billing_unknown") return { ok: false, error: "hold_closed" };
  const next = clone(envelope);
  next.uncertainMicros -= hold.estimatedMicros;
  if (decision.kind === "release") {
    return { ok: true, envelope: next, hold: { ...hold, state: "released" } };
  }
  if (!isUsdMicros(decision.actualMicros)) return { ok: false, error: "invalid_amount" };
  next.consumedMicros += decision.actualMicros;
  let overdraft: UsdMicros = 0;
  if (decision.actualMicros > hold.estimatedMicros) {
    overdraft = decision.actualMicros - hold.estimatedMicros;
    next.overdraftMicros += overdraft;
  }
  return { ok: true, envelope: next, hold: { ...hold, state: "settled", actualMicros: decision.actualMicros } };
}

export function replaceHold(holds: readonly BudgetHold[], hold: BudgetHold): BudgetHold[] {
  const index = holds.findIndex((item) => item.id === hold.id);
  if (index < 0) return [...holds, hold];
  const next = [...holds];
  next[index] = hold;
  return next;
}

export function assertAccounting(envelope: Envelope): boolean {
  return (
    envelope.authorizedMicros >= 0 &&
    envelope.consumedMicros >= 0 &&
    envelope.reservedMicros >= 0 &&
    envelope.uncertainMicros >= 0 &&
    envelope.overdraftMicros >= 0 &&
    Number.isInteger(envelope.authorizedMicros) &&
    Number.isInteger(envelope.consumedMicros)
  );
}

