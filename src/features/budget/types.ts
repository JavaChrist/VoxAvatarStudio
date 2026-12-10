import type { UsdMicros } from "./money.ts";

export const BUDGET_STATUSES = ["unauthorized", "active", "suspended", "exhausted", "overdrawn"] as const;
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

export const HOLD_STATES = ["reserved", "settled", "released", "billing_unknown"] as const;
export type HoldState = (typeof HOLD_STATES)[number];

export const REQUEST_KINDS = ["open", "increase"] as const;
export type BudgetRequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_STATES = ["pending", "accepted", "rejected"] as const;
export type BudgetRequestState = (typeof REQUEST_STATES)[number];

export const LEDGER_KINDS = [
  "grant",
  "increase",
  "reduce",
  "suspend",
  "resume",
  "reserve",
  "settle",
  "release",
  "uncertain",
  "regularize",
  "overdraft",
  "request",
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export interface Envelope {
  authorizedMicros: UsdMicros;
  consumedMicros: UsdMicros;
  reservedMicros: UsdMicros;
  uncertainMicros: UsdMicros;
  overdraftMicros: UsdMicros;
  suspended: boolean;
  grantedOnce: boolean;
  forecastMarginBps: number;
  holdMarginBps: number;
}

export interface BudgetHold {
  id: string;
  operation: string;
  estimatedMicros: UsdMicros;
  actualMicros: UsdMicros | null;
  state: HoldState;
  clientOperationId: string;
}

export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  amountMicros: UsdMicros;
  reason: string;
  holdId?: string;
  actorType: "session" | "assistant" | "system";
  actorId: string;
  at: string;
}

export interface BudgetRequest {
  id: string;
  kind: BudgetRequestKind;
  amountMicros: UsdMicros;
  reason: string;
  status: BudgetRequestState;
  assistantId: string;
  clientOperationId: string;
  forecastId?: string;
  createdAt: string;
}

export interface BudgetSnapshot {
  currency: "USD";
  status: BudgetStatus;
  authorizedMicros: UsdMicros;
  consumedMicros: UsdMicros;
  reservedMicros: UsdMicros;
  uncertainMicros: UsdMicros;
  overdraftMicros: UsdMicros;
  availableMicros: UsdMicros;
  forecastMarginBps: number;
  holdMarginBps: number;
}

export type EngineFailure =
  | "unauthorized"
  | "insufficient"
  | "suspended"
  | "overdrawn"
  | "exhausted"
  | "already_authorized"
  | "hold_missing"
  | "hold_closed"
  | "billing_unknown"
  | "ambiguous"
  | "invalid_amount"
  | "reduce_below_committed"
  | "not_an_increase"
  | "not_a_reduce";

export type EngineOk<T> = { ok: true } & T;
export type EngineErr = { ok: false; error: EngineFailure };
export type EngineResult<T> = EngineOk<T> | EngineErr;
