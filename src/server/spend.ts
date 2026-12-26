import "server-only";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";
import { avatarCostUsd } from "@/features/projects/pricing";
import type { AvatarVideo } from "@/features/projects/video";
import { usdToMicros } from "@/features/budget/money";
import { getProjectBudget, newClientOperationId, reserveProjectHold, settleProjectHold, type BudgetActor } from "./budget";
import { adminDb } from "./firebase-admin";
import {
  runPaidFlow,
  skipHold,
  SPEND_ERROR_STATUS,
  type PaidDecision,
  type PaidErr,
  type PaidOk,
  type PaidPorts,
} from "@/features/budget/paid-flow";
import type { UsdMicros } from "@/features/budget/money";
import { lockVerdict } from "@/features/budget/spend-lock";
import type { Envelope, HoldState } from "@/features/budget/types";

const budgetDoc = (projectId: string) => adminDb().collection("projectBudgets").doc(projectId);

/** Chemin de l'entrée d'une opération dans la carte des verrous : le nom contient `:` et `#`, d'où FieldPath. */
const spendLockField = (operation: string) => new FieldPath("spendLocks", operation);

type ClaimOutcome = { kind: "claimed" } | { kind: "held" } | { kind: "expired"; holdId: string };

/**
 * Prend le verrou d'une opération. Un verrou n'est respecté que si sa réservation est encore ouverte et récente :
 * une fonction coupée en route, ou un ancien verrou jamais effacé, bloquerait sinon l'opération pour toujours.
 */
async function tryClaimLock(uid: string, projectId: string, operation: string, holdId: string, replay: boolean): Promise<ClaimOutcome> {
  const ref = budgetDoc(projectId);
  return adminDb().runTransaction(async (transaction): Promise<ClaimOutcome> => {
    const snap = await transaction.get(ref);
    if (snap.exists && snap.get("ownerUid") !== uid) return { kind: "held" };
    const current = (snap.get("spendLocks") as Record<string, string> | undefined)?.[operation];
    if (current && current !== holdId && !replay) {
      const hold = await transaction.get(ref.collection("holds").doc(current));
      const updatedAt: unknown = hold.get("updatedAt");
      const verdict = lockVerdict(
        operation,
        hold.exists
          ? { state: hold.get("state") as HoldState, updatedAtMs: updatedAt instanceof Timestamp ? updatedAt.toMillis() : 0 }
          : null,
      );
      if (verdict === "held") return { kind: "held" };
      if (verdict === "expired") return { kind: "expired", holdId: current };
      console.warn("[spend] stale lock taken over", { operation });
    }
    transaction.set(
      ref,
      { ownerUid: uid, projectId, spendLocks: { [operation]: holdId }, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return { kind: "claimed" };
  });
}

/** Retire le verrou d'une réservation, sans toucher à celui qu'une autre aurait pris depuis. */
async function dropLock(projectId: string, holdId: string) {
  const ref = budgetDoc(projectId);
  await adminDb().runTransaction(async (transaction) => {
    const locks = ((await transaction.get(ref)).get("spendLocks") as Record<string, string> | undefined) ?? {};
    const operation = Object.keys(locks).find((key) => locks[key] === holdId);
    if (!operation) return;
    // Un `set` fusionné garderait la clé : seul FieldValue.delete() retire vraiment une entrée de la carte.
    transaction.update(ref, spendLockField(operation), FieldValue.delete(), "updatedAt", FieldValue.serverTimestamp());
  });
}

function firestorePorts(uid: string, projectId: string, actor: BudgetActor): PaidPorts {
  return {
    async reserve(input) {
      return reserveProjectHold(uid, projectId, { ...input, actor });
    },
    async settle(holdId, decision, reason) {
      return settleProjectHold(uid, projectId, holdId, decision, actor, reason);
    },
    async claimLock(operation, holdId, replay) {
      let outcome = await tryClaimLock(uid, projectId, operation, holdId, replay);
      if (outcome.kind === "expired") {
        // Personne ne sait si l'appel coupé a été facturé : sa réserve devient incertaine, elle n'est jamais rendue d'office.
        await settleProjectHold(uid, projectId, outcome.holdId, { kind: "uncertain" }, actor, "lock_expired");
        outcome = await tryClaimLock(uid, projectId, operation, holdId, replay);
      }
      return outcome.kind === "claimed" ? { ok: true } : { ok: false, error: "in_progress" };
    },
    async releaseLock(_operation, holdId) {
      await dropLock(projectId, holdId);
    },
  };
}

export async function loadSpendEnvelope(uid: string, projectId: string): Promise<Envelope | null> {
  const owned = await getProjectBudget(uid, projectId);
  return owned?.envelope ?? null;
}

export async function runStudioPaid<T>(input: {
  uid: string;
  projectId: string;
  operation: string;
  estimateMicros: UsdMicros;
  actor: BudgetActor;
  clientOperationId?: string;
  submit: (ctl: { markSubmitted: () => void; holdId: string }) => Promise<T>;
  actualMicros: (result: T) => UsdMicros | null;
  settleMode?: "immediate" | "deferred";
}): Promise<PaidOk<T> | PaidErr> {
  const envelope = await loadSpendEnvelope(input.uid, input.projectId);
  if (!envelope && !skipHold(input.estimateMicros)) {
    return { ok: false, error: "unauthorized", status: 409 };
  }
  return runPaidFlow({
    ports: firestorePorts(input.uid, input.projectId, input.actor),
    envelope: envelope ?? {
      authorizedMicros: 0,
      consumedMicros: 0,
      reservedMicros: 0,
      uncertainMicros: 0,
      overdraftMicros: 0,
      suspended: false,
      grantedOnce: false,
      forecastMarginBps: 2000,
      holdMarginBps: 0,
    },
    operation: input.operation,
    estimateMicros: input.estimateMicros,
    clientOperationId: input.clientOperationId ?? newClientOperationId(),
    submit: input.submit,
    actualMicros: input.actualMicros,
    settleMode: input.settleMode,
  });
}

export async function settleStudioHold(
  uid: string,
  projectId: string,
  holdId: string,
  decision: PaidDecision,
  actor: BudgetActor,
  reason: string,
) {
  let result: { ok: true } | { ok: false; error: string } = await settleProjectHold(uid, projectId, holdId, decision, actor, reason);
  // Clip donné pour perdu puis livré par fal : son coût est maintenant connu, il remplace la réserve incertaine.
  if (!result.ok && result.error === "billing_unknown" && decision.kind === "settle") {
    result = await settleProjectHold(uid, projectId, holdId, { kind: "impute", actualMicros: decision.actualMicros }, actor, reason);
  }
  // Réservation déjà close par un autre suivi : rien à imputer deux fois, mais le verrou doit partir quand même.
  if (!result.ok && result.error === "hold_closed") result = { ok: true };
  if (result.ok) await dropLock(projectId, holdId);
  return result;
}

export class SpendBusyError extends Error {
  readonly code = "in_progress" as const;
  constructor() {
    super("in_progress");
  }
}

export function spendErrorResponse(error: string) {
  return { error, status: SPEND_ERROR_STATUS[error] ?? 409 };
}

/** Imputation Kling : uniquement done/failed avec holdId. Jamais de libération auto sur échec fal. */
export async function settleAvatarSpend(projectId: string, video: AvatarVideo) {
  if (!video.holdId) return;
  if (video.state !== "done" && video.state !== "failed") return;
  const snap = await budgetDoc(projectId).get();
  const uid = snap.get("ownerUid");
  if (typeof uid !== "string") return;
  const actor: BudgetActor = { type: "system", id: "avatar-complete" };
  if (video.state === "done") {
    const micros = video.durationSeconds != null ? usdToMicros(avatarCostUsd(video.durationSeconds)) : null;
    const decision = micros != null ? ({ kind: "settle", actualMicros: micros } as const) : ({ kind: "uncertain" } as const);
    await settleStudioHold(uid, projectId, video.holdId, decision, actor, "generate_avatar_video");
    return;
  }
  await settleStudioHold(uid, projectId, video.holdId, { kind: "uncertain" }, actor, "avatar_failed");
}

export { newClientOperationId };
