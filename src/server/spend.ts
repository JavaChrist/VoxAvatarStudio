import "server-only";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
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
import type { Envelope } from "@/features/budget/types";

const budgetDoc = (projectId: string) => adminDb().collection("projectBudgets").doc(projectId);

/** Chemin de l'entrée d'une opération dans la carte des verrous : le nom contient `:` et `#`, d'où FieldPath. */
const spendLockField = (operation: string) => new FieldPath("spendLocks", operation);

function firestorePorts(uid: string, projectId: string, actor: BudgetActor): PaidPorts {
  return {
    async reserve(input) {
      return reserveProjectHold(uid, projectId, { ...input, actor });
    },
    async settle(holdId, decision, reason) {
      return settleProjectHold(uid, projectId, holdId, decision, actor, reason);
    },
    async claimLock(operation, holdId, replay) {
      const ref = budgetDoc(projectId);
      let outcome: { ok: true } | { ok: false; error: "in_progress" } = { ok: true };
      await adminDb().runTransaction(async (transaction) => {
        const snap = await transaction.get(ref);
        if (snap.exists && snap.get("ownerUid") !== uid) {
          outcome = { ok: false, error: "in_progress" };
          return;
        }
        const locks = { ...((snap.get("spendLocks") as Record<string, string> | undefined) ?? {}) };
        const current = locks[operation];
        if (current && current !== holdId && !replay) {
          outcome = { ok: false, error: "in_progress" };
          return;
        }
        locks[operation] = holdId;
        transaction.set(ref, { ownerUid: uid, projectId, spendLocks: locks, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      });
      return outcome;
    },
    async releaseLock(operation, holdId) {
      const ref = budgetDoc(projectId);
      await adminDb().runTransaction(async (transaction) => {
        const snap = await transaction.get(ref);
        const locks = (snap.get("spendLocks") as Record<string, string> | undefined) ?? {};
        if (locks[operation] !== holdId) return;
        // Un `set` fusionné garderait la clé : seul FieldValue.delete() retire vraiment une entrée de la carte.
        transaction.update(ref, spendLockField(operation), FieldValue.delete(), "updatedAt", FieldValue.serverTimestamp());
      });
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
  const result = await settleProjectHold(uid, projectId, holdId, decision, actor, reason);
  if (!result.ok && (result.error === "hold_closed" || (decision.kind === "uncertain" && result.error === "billing_unknown"))) {
    return { ok: true as const };
  }
  if (result.ok) {
    const ref = budgetDoc(projectId);
    const snap = await ref.get();
    const locks = { ...((snap.get("spendLocks") as Record<string, string> | undefined) ?? {}) };
    const operation = Object.entries(locks).find(([, id]) => id === holdId)?.[0];
    if (operation) {
      await ref.update(spendLockField(operation), FieldValue.delete(), "updatedAt", FieldValue.serverTimestamp());
    }
  }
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
