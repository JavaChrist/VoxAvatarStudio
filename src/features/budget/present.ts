import { formatUsd, microsToUsdNumber } from "./money.ts";
import type { BudgetRequest, BudgetSnapshot, LedgerEntry } from "./types.ts";

export function presentBudget(snapshot: BudgetSnapshot, projectId: string, topic?: string) {
  return {
    projectId,
    topic: topic ?? null,
    currency: snapshot.currency,
    status: snapshot.status,
    authorizedMicros: snapshot.authorizedMicros,
    authorizedUsd: microsToUsdNumber(snapshot.authorizedMicros),
    consumedUsd: microsToUsdNumber(snapshot.consumedMicros),
    reservedUsd: microsToUsdNumber(snapshot.reservedMicros),
    uncertainUsd: microsToUsdNumber(snapshot.uncertainMicros),
    overdraftUsd: microsToUsdNumber(snapshot.overdraftMicros),
    availableUsd: microsToUsdNumber(snapshot.availableMicros),
    availableMicros: snapshot.availableMicros,
    authorizedLabel: formatUsd(snapshot.authorizedMicros),
    consumedLabel: formatUsd(snapshot.consumedMicros),
    reservedLabel: formatUsd(snapshot.reservedMicros),
    uncertainLabel: formatUsd(snapshot.uncertainMicros),
    overdraftLabel: formatUsd(snapshot.overdraftMicros),
    availableLabel: formatUsd(snapshot.availableMicros),
    forecastMarginBps: snapshot.forecastMarginBps,
    holdMarginBps: snapshot.holdMarginBps,
  };
}

export function presentLedger(entry: LedgerEntry) {
  return {
    id: entry.id,
    kind: entry.kind,
    amountUsd: microsToUsdNumber(entry.amountMicros),
    amountLabel: formatUsd(entry.amountMicros),
    reason: entry.reason,
    holdId: entry.holdId ?? null,
    actorType: entry.actorType,
    actorId: entry.actorId,
    at: entry.at,
  };
}

export function presentRequest(request: BudgetRequest) {
  return {
    id: request.id,
    kind: request.kind,
    amountMicros: request.amountMicros,
    amountUsd: microsToUsdNumber(request.amountMicros),
    amountLabel: formatUsd(request.amountMicros),
    reason: request.reason,
    status: request.status,
    assistantId: request.assistantId,
    forecastId: request.forecastId ?? null,
    createdAt: request.createdAt,
  };
}

/** Hausse / baisse : le montant demandé est un nouveau total, pas un delta. */
export function presentBudgetChange(currentAuthorizedMicros: number, requestedTotalMicros: number) {
  const current = currentAuthorizedMicros > 0 ? currentAuthorizedMicros : 0;
  const requested = requestedTotalMicros > 0 ? requestedTotalMicros : 0;
  const delta = requested - current;
  const increase = delta > 0 ? delta : 0;
  return {
    currentAuthorizedLabel: formatUsd(current),
    desiredIncreaseLabel: formatUsd(increase),
    requestedTotalLabel: formatUsd(requested),
  };
}

export const BUDGET_STATUS_LABELS: Record<BudgetSnapshot["status"], string> = {
  unauthorized: "Non autorisé",
  active: "Actif",
  suspended: "Suspendu",
  exhausted: "Épuisé",
  overdrawn: "Dépassé",
};
