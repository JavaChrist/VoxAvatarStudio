import "server-only";
import { FieldValue, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { createHash, randomBytes } from "node:crypto";
import {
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
} from "@/features/budget/engine";
import { isUsdMicros, resolveGrantAmount, type UsdMicros } from "@/features/budget/money";
import type { BudgetHold, BudgetRequest, Envelope, LedgerEntry, LedgerKind } from "@/features/budget/types";
import { budgetRequestDocId, isBudgetGrantor } from "@/features/budget/grantor";
import { EXPENSES_CLEAR_LIMIT, emptiedExpenseArchive, type CompactExpenseArchive } from "@/features/budget/history";
import { getProject } from "./projects";
import { adminDb } from "./firebase-admin";
import type { SessionUser } from "./session";
import type { McpIdentity } from "./mcp-context";

function configuredBudgetGrantorUid(): string {
  return process.env.VOX_MCP_UID?.trim() ?? "";
}

function requireBudgetGrantor(user: SessionUser): { ok: true } | { ok: false; error: "forbidden"; status: 403 } {
  if (!isBudgetGrantor(user.uid, configuredBudgetGrantorUid())) {
    return { ok: false, error: "forbidden", status: 403 };
  }
  return { ok: true };
}

const envelopes = () => adminDb().collection("projectBudgets");
const budgetDoc = (projectId: string) => envelopes().doc(projectId);
const holdsCol = (projectId: string) => budgetDoc(projectId).collection("holds");
const ledgerCol = (projectId: string) => budgetDoc(projectId).collection("ledger");
const requestsCol = (projectId: string) => budgetDoc(projectId).collection("requests");

export type BudgetActor = { type: "session" | "assistant" | "system"; id: string };
type Actor = BudgetActor;

function toIso(value: unknown) {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === "string") return value;
  return new Date(0).toISOString();
}

function readEnvelope(snapshot: DocumentSnapshot | undefined): Envelope {
  if (!snapshot?.exists) return emptyEnvelope();
  const data = snapshot.data() ?? {};
  return {
    authorizedMicros: Number(data.authorizedMicros) || 0,
    consumedMicros: Number(data.consumedMicros) || 0,
    reservedMicros: Number(data.reservedMicros) || 0,
    uncertainMicros: Number(data.uncertainMicros) || 0,
    overdraftMicros: Number(data.overdraftMicros) || 0,
    suspended: data.suspended === true,
    grantedOnce: data.grantedOnce === true,
    forecastMarginBps: Number.isInteger(data.forecastMarginBps) ? data.forecastMarginBps : emptyEnvelope().forecastMarginBps,
    holdMarginBps: Number.isInteger(data.holdMarginBps) ? data.holdMarginBps : emptyEnvelope().holdMarginBps,
  };
}

function envelopeFields(envelope: Envelope) {
  return {
    authorizedMicros: envelope.authorizedMicros,
    consumedMicros: envelope.consumedMicros,
    reservedMicros: envelope.reservedMicros,
    uncertainMicros: envelope.uncertainMicros,
    overdraftMicros: envelope.overdraftMicros,
    suspended: envelope.suspended,
    grantedOnce: envelope.grantedOnce,
    forecastMarginBps: envelope.forecastMarginBps,
    holdMarginBps: envelope.holdMarginBps,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

function readHold(snapshot: DocumentSnapshot): BudgetHold {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    operation: String(data.operation ?? ""),
    estimatedMicros: Number(data.estimatedMicros) || 0,
    actualMicros: data.actualMicros === null || data.actualMicros === undefined ? null : Number(data.actualMicros),
    state: data.state,
    clientOperationId: String(data.clientOperationId ?? ""),
  };
}

function readRequest(snapshot: DocumentSnapshot): BudgetRequest {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    kind: data.kind,
    amountMicros: Number(data.amountMicros) || 0,
    reason: String(data.reason ?? ""),
    status: data.status,
    assistantId: String(data.assistantId ?? ""),
    clientOperationId: String(data.clientOperationId ?? ""),
    forecastId: typeof data.forecastId === "string" ? data.forecastId : undefined,
    createdAt: toIso(data.createdAt),
  };
}

function readLedger(snapshot: DocumentSnapshot): LedgerEntry {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    kind: data.kind,
    amountMicros: Number(data.amountMicros) || 0,
    reason: String(data.reason ?? ""),
    holdId: typeof data.holdId === "string" ? data.holdId : undefined,
    actorType: data.actorType,
    actorId: String(data.actorId ?? ""),
    at: toIso(data.at),
  };
}

async function ownedProjectOrNull(uid: string, projectId: string) {
  return getProject(uid, projectId);
}

export async function getProjectBudget(uid: string, projectId: string) {
  const project = await ownedProjectOrNull(uid, projectId);
  if (!project) return null;
  const snapshot = await budgetDoc(projectId).get();
  if (snapshot.exists && snapshot.get("ownerUid") !== uid) return null;
  return { project, envelope: readEnvelope(snapshot), snapshot: snapshotOf(readEnvelope(snapshot)) };
}

export async function listProjectExpenses(uid: string, projectId: string, limit = 50, cursor?: string) {
  const owned = await getProjectBudget(uid, projectId);
  if (!owned) return null;
  const take = Math.min(100, Math.max(1, limit));
  const col = ledgerCol(projectId);
  if (cursor) {
    const cursorSnap = await col.doc(cursor).get();
    if (!cursorSnap.exists) return [];
    const query = await col.orderBy("at", "desc").startAfter(cursorSnap).limit(take).get();
    return query.docs.map(readLedger);
  }
  const query = await col.orderBy("at", "desc").limit(take).get();
  return query.docs.map(readLedger);
}

export async function listProjectRequests(uid: string, projectId: string) {
  const owned = await getProjectBudget(uid, projectId);
  if (!owned) return null;
  const query = await requestsCol(projectId).orderBy("createdAt", "desc").limit(50).get();
  return query.docs.map(readRequest);
}

export async function listAccountBudgets(uid: string) {
  const cards = await adminDb().collection("projects").where("ownerUid", "==", uid).get();
  const topics = new Map(cards.docs.map((doc) => [doc.id, String(doc.get("topic") ?? "")]));
  const envelopesSnap = await envelopes().where("ownerUid", "==", uid).get();
  const byId = new Map(envelopesSnap.docs.map((doc) => [doc.id, readEnvelope(doc)]));
  let pendingRequestCount = 0;
  let billingUnknownCount = 0;
  for (const doc of envelopesSnap.docs) {
    if (doc.get("ownerUid") !== uid) continue;
    pendingRequestCount += Number(doc.get("pendingRequestCount")) || 0;
    billingUnknownCount += Number(doc.get("billingUnknownCount")) || 0;
  }
  return {
    projects: [...topics.entries()].map(([projectId, topic]) => ({
      projectId,
      topic,
      snapshot: snapshotOf(byId.get(projectId) ?? emptyEnvelope()),
    })),
    pendingRequestCount,
    billingUnknownCount,
  };
}

function ledgerPayload(
  uid: string,
  projectId: string,
  kind: LedgerKind,
  amount: UsdMicros,
  reason: string,
  actor: Actor,
  holdId?: string,
) {
  return {
    ownerUid: uid,
    projectId,
    kind,
    amountMicros: amount,
    reason,
    holdId: holdId ?? null,
    actorType: actor.type,
    actorId: actor.id,
    at: FieldValue.serverTimestamp(),
  };
}

export type GrantAction = "authorize" | "increase" | "reduce" | "suspend" | "resume";

export async function applyGrant(
  user: SessionUser,
  projectId: string,
  action: GrantAction,
  input: { amountMicros?: UsdMicros; reason: string; requestId?: string },
) {
  const grantor = requireBudgetGrantor(user);
  if (!grantor.ok) return grantor;
  const project = await ownedProjectOrNull(user.uid, projectId);
  if (!project) return { ok: false as const, error: "not_found" as const, status: 404 };
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) return { ok: false as const, error: "invalid_input" as const, status: 400 };
  const actor: Actor = { type: "session", id: user.email };
  const envelopeRef = budgetDoc(projectId);
  let error: string | null = null;
  await adminDb().runTransaction(async (transaction) => {
    const envelopeSnap = await transaction.get(envelopeRef);
    const requestRef = input.requestId ? requestsCol(projectId).doc(input.requestId) : null;
    const requestSnap = requestRef ? await transaction.get(requestRef) : null;
    if (envelopeSnap.exists && envelopeSnap.get("ownerUid") && envelopeSnap.get("ownerUid") !== user.uid) {
      error = "forbidden";
      return;
    }
    let amountMicros = input.amountMicros;
    let acceptRequest = false;
    if (input.requestId) {
      if (
        !requestSnap?.exists ||
        requestSnap.get("ownerUid") !== user.uid ||
        requestSnap.get("projectId") !== projectId
      ) {
        error = "request_not_found";
        return;
      }
      if (requestSnap.get("status") !== "pending") {
        error = "request_not_pending";
        return;
      }
      const requested = Number(requestSnap.get("amountMicros"));
      if (!isUsdMicros(requested) || requested <= 0) {
        error = "invalid_amount";
        return;
      }
      const granted = resolveGrantAmount(requested, input.amountMicros);
      if (granted == null) {
        error = "invalid_amount";
        return;
      }
      amountMicros = granted;
      acceptRequest = true;
    }
    const current = readEnvelope(envelopeSnap);
    let next = current;
    let kind: LedgerKind = "grant";
    let amount: UsdMicros = 0;
    if (action === "authorize") {
      if (!isUsdMicros(amountMicros) || !amountMicros) {
        error = "invalid_amount";
        return;
      }
      const result = grantEnvelope(current, amountMicros);
      if (!result.ok) {
        error = result.error;
        return;
      }
      next = result.envelope;
      amount = amountMicros;
      kind = "grant";
    } else if (action === "increase") {
      if (!isUsdMicros(amountMicros) || !amountMicros) {
        error = "invalid_amount";
        return;
      }
      const result = increaseEnvelope(current, amountMicros);
      if (!result.ok) {
        error = result.error;
        return;
      }
      next = result.envelope;
      amount = result.deltaMicros;
      kind = "increase";
    } else if (action === "reduce") {
      if (!isUsdMicros(amountMicros)) {
        error = "invalid_amount";
        return;
      }
      const result = reduceEnvelope(current, amountMicros);
      if (!result.ok) {
        error = result.error;
        return;
      }
      next = result.envelope;
      amount = result.deltaMicros;
      kind = "reduce";
    } else if (action === "suspend") {
      const result = suspendEnvelope(current);
      if (!result.ok) {
        error = result.error;
        return;
      }
      next = result.envelope;
      kind = "suspend";
    } else {
      const result = resumeEnvelope(current);
      if (!result.ok) {
        error = result.error;
        return;
      }
      next = result.envelope;
      kind = "resume";
    }
    transaction.set(
      envelopeRef,
      {
        ownerUid: user.uid,
        projectId,
        ...(current.grantedOnce ? {} : { createdAt: FieldValue.serverTimestamp() }),
        ...envelopeFields(next),
      },
      { merge: true },
    );
    transaction.set(ledgerCol(projectId).doc(), ledgerPayload(user.uid, projectId, kind, amount, reason, actor));
    if (acceptRequest && requestRef) {
      transaction.update(requestRef, { status: "accepted", decidedAt: FieldValue.serverTimestamp(), decidedBy: user.email });
      transaction.set(envelopeRef, { pendingRequestCount: FieldValue.increment(-1) }, { merge: true });
    }
  });
  if (error) {
    const status = error === "invalid_amount" || error === "invalid_input" ? 400 : error === "forbidden" ? 403 : error === "request_not_found" || error === "not_found" ? 404 : 409;
    return { ok: false as const, error, status };
  }
  const loaded = await getProjectBudget(user.uid, projectId);
  return { ok: true as const, snapshot: loaded?.snapshot ?? snapshotOf(emptyEnvelope()) };
}

export async function rejectBudgetRequest(user: SessionUser, projectId: string, requestId: string, reason: string) {
  const grantor = requireBudgetGrantor(user);
  if (!grantor.ok) return grantor;
  const project = await ownedProjectOrNull(user.uid, projectId);
  if (!project) return { ok: false as const, error: "not_found" as const, status: 404 };
  const ref = requestsCol(projectId).doc(requestId);
  // Une demande ne se décide qu'une fois : un double clic décomptait deux fois, et un refus pouvait réécrire un accord.
  return adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("ownerUid") !== user.uid || snapshot.get("projectId") !== projectId) {
      return { ok: false as const, error: "not_found" as const, status: 404 };
    }
    if (snapshot.get("status") !== "pending") return { ok: false as const, error: "request_not_pending" as const, status: 409 };
    transaction.update(ref, { status: "rejected", decidedAt: FieldValue.serverTimestamp(), decidedBy: user.email, decisionReason: reason.slice(0, 500) });
    transaction.set(budgetDoc(projectId), { pendingRequestCount: FieldValue.increment(-1) }, { merge: true });
    return { ok: true as const };
  });
}

export async function requestBudget(
  identity: McpIdentity | SessionUser,
  projectId: string,
  input: { kind: "open" | "increase"; amountMicros: UsdMicros; reason: string; clientOperationId: string; forecastId?: string },
) {
  const uid = "uid" in identity ? identity.uid : (identity as SessionUser).uid;
  const assistantId = "assistantId" in identity ? identity.assistantId : "studio";
  const project = await ownedProjectOrNull(uid, projectId);
  if (!project) return { ok: false as const, error: "not_found" as const, status: 404 };
  if (!isUsdMicros(input.amountMicros) || input.amountMicros <= 0) {
    return { ok: false as const, error: "invalid_amount" as const, status: 400 };
  }
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 3) return { ok: false as const, error: "invalid_input" as const, status: 400 };
  const owned = await getProjectBudget(uid, projectId);
  const status = owned?.snapshot.status ?? "unauthorized";
  if (input.kind === "open" && status !== "unauthorized") {
    return { ok: false as const, error: "already_authorized" as const, status: 409 };
  }
  if (input.kind === "increase" && status === "unauthorized") {
    return { ok: false as const, error: "unauthorized" as const, status: 409 };
  }
  if (input.kind === "increase" && (owned?.snapshot.authorizedMicros ?? 0) >= input.amountMicros) {
    return { ok: false as const, error: "not_an_increase" as const, status: 409 };
  }
  const docId = budgetRequestDocId(uid, projectId, input.clientOperationId);
  const ref = requestsCol(projectId).doc(docId);
  const existing = await ref.get();
  if (existing.exists) {
    if (existing.get("ownerUid") !== uid) return { ok: false as const, error: "not_found" as const, status: 404 };
    return { ok: true as const, request: readRequest(existing), replay: true };
  }
  const payload = {
    ownerUid: uid,
    projectId,
    kind: input.kind,
    amountMicros: input.amountMicros,
    reason,
    status: "pending",
    assistantId,
    clientOperationId: input.clientOperationId,
    forecastId: input.forecastId ?? null,
    createdAt: FieldValue.serverTimestamp(),
  };
  await ref.create(payload);
  await budgetDoc(projectId).set({ ownerUid: uid, projectId, pendingRequestCount: FieldValue.increment(1) }, { merge: true });
  await ledgerCol(projectId).doc().set(ledgerPayload(uid, projectId, "request", input.amountMicros, reason, { type: assistantId === "studio" ? "session" : "assistant", id: assistantId }));
  const created = await ref.get();
  return { ok: true as const, request: readRequest(created), replay: false };
}

/** Réserve transactionnelle. holdId = sha256(uid:projectId:clientOperationId). */
export async function reserveProjectHold(
  uid: string,
  projectId: string,
  input: { operation: string; estimateMicros: UsdMicros; clientOperationId: string; actor: Actor; holdMarginBps?: number },
) {
  const project = await ownedProjectOrNull(uid, projectId);
  if (!project) return { ok: false as const, error: "not_found" as const };
  const holdId = createHash("sha256").update(`${uid}:${projectId}:${input.clientOperationId}`).digest("hex").slice(0, 40);
  const envelopeRef = budgetDoc(projectId);
  const holdRef = holdsCol(projectId).doc(holdId);
  let outcome: { ok: true; hold: BudgetHold; replay: boolean } | { ok: false; error: string } = { ok: false, error: "server_error" };
  await adminDb().runTransaction(async (transaction) => {
    const envelopeSnap = await transaction.get(envelopeRef);
    if (envelopeSnap.exists && envelopeSnap.get("ownerUid") !== uid) {
      outcome = { ok: false, error: "not_found" };
      return;
    }
    const holdSnap = await transaction.get(holdRef);
    const holds = holdSnap.exists ? [readHold(holdSnap)] : [];
    const current = readEnvelope(envelopeSnap);
    const result = reserveHold(current, holds, {
      id: holdId,
      operation: input.operation,
      estimateMicros: input.estimateMicros,
      clientOperationId: input.clientOperationId,
      holdMarginBps: input.holdMarginBps,
    });
    if (!result.ok) {
      outcome = { ok: false, error: result.error };
      return;
    }
    if (!result.replay) {
      transaction.set(envelopeRef, { ownerUid: uid, projectId, ...envelopeFields(result.envelope) }, { merge: true });
      transaction.set(holdRef, {
        ownerUid: uid,
        projectId,
        operation: result.hold.operation,
        estimatedMicros: result.hold.estimatedMicros,
        actualMicros: null,
        state: result.hold.state,
        clientOperationId: result.hold.clientOperationId,
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.set(ledgerCol(projectId).doc(), ledgerPayload(uid, projectId, "reserve", result.hold.estimatedMicros, input.operation, input.actor, holdId));
    }
    outcome = { ok: true, hold: result.hold, replay: result.replay };
  });
  return outcome;
}

export async function settleProjectHold(
  uid: string,
  projectId: string,
  holdId: string,
  decision: { kind: "settle"; actualMicros: UsdMicros } | { kind: "release" } | { kind: "uncertain" } | { kind: "impute"; actualMicros: UsdMicros } | { kind: "regularize-release" },
  actor: Actor,
  reason: string,
) {
  const envelopeRef = budgetDoc(projectId);
  const holdRef = holdsCol(projectId).doc(holdId);
  let outcome: { ok: true } | { ok: false; error: string } = { ok: false, error: "server_error" };
  await adminDb().runTransaction(async (transaction) => {
    const envelopeSnap = await transaction.get(envelopeRef);
    const holdSnap = await transaction.get(holdRef);
    if (!holdSnap.exists || holdSnap.get("ownerUid") !== uid || holdSnap.get("projectId") !== projectId) {
      outcome = { ok: false, error: "hold_missing" };
      return;
    }
    const envelope = readEnvelope(envelopeSnap);
    const holds = [readHold(holdSnap)];
    // Déjà incertaine : ne pas la recompter ni ajouter une seconde ligne à l'historique.
    if (decision.kind === "uncertain" && holds[0]!.state === "billing_unknown") {
      outcome = { ok: true };
      return;
    }
    const applied =
      decision.kind === "settle"
        ? settleHold(envelope, holds, holdId, decision.actualMicros)
        : decision.kind === "release"
          ? releaseHold(envelope, holds, holdId)
          : decision.kind === "uncertain"
            ? markHoldUncertain(envelope, holds, holdId)
            : decision.kind === "impute"
              ? regularizeHold(envelope, holds, holdId, { kind: "impute", actualMicros: decision.actualMicros })
              : regularizeHold(envelope, holds, holdId, { kind: "release" });
    if (!applied.ok) {
      outcome = { ok: false, error: applied.error };
      return;
    }
    transaction.set(envelopeRef, { ownerUid: uid, projectId, ...envelopeFields(applied.envelope) }, { merge: true });
    transaction.set(holdRef, {
      ownerUid: uid,
      projectId,
      operation: applied.hold.operation,
      estimatedMicros: applied.hold.estimatedMicros,
      actualMicros: applied.hold.actualMicros,
      state: applied.hold.state,
      clientOperationId: applied.hold.clientOperationId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const kind: LedgerKind =
      decision.kind === "settle" ? "settle" : decision.kind === "uncertain" ? "uncertain" : decision.kind === "impute" ? "regularize" : "release";
    transaction.set(ledgerCol(projectId).doc(), ledgerPayload(uid, projectId, kind, applied.hold.actualMicros ?? applied.hold.estimatedMicros, reason, actor, holdId));
    if (decision.kind === "uncertain") {
      transaction.set(envelopeRef, { billingUnknownCount: FieldValue.increment(1) }, { merge: true });
    }
    if (decision.kind === "impute" || decision.kind === "regularize-release") {
      transaction.set(envelopeRef, { billingUnknownCount: FieldValue.increment(-1) }, { merge: true });
    }
    outcome = { ok: true };
  });
  return outcome;
}

export function newClientOperationId() {
  return randomBytes(16).toString("hex");
}

/** Masque un projet dans le tableau Dépenses. N'efface ni médias ni historique. Propriétaire du projet, pas le grantor. */
export async function setDashboardHidden(user: SessionUser, projectId: string, hidden: boolean) {
  const project = await ownedProjectOrNull(user.uid, projectId);
  const budget = await budgetDoc(projectId).get();
  if (!project && (!budget.exists || budget.get("ownerUid") !== user.uid)) {
    return { ok: false as const, error: "not_found" as const, status: 404 };
  }
  await budgetDoc(projectId).set({ ownerUid: user.uid, projectId, dashboardHidden: hidden === true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true as const, hidden: hidden === true };
}

function isCompactArchive(value: unknown): value is CompactExpenseArchive {
  if (!value || typeof value !== "object") return false;
  const data = value as CompactExpenseArchive;
  return typeof data.topic === "string" && Array.isArray(data.lines);
}

/**
 * Oublie le suivi des coûts (projets vivants compris). Grantor seulement.
 * Ne touche ni aux médias ni aux soldes d'enveloppe (pas de recréditation).
 */
export async function clearProjectExpenses(user: SessionUser, projectIds: readonly string[], confirmed: boolean) {
  const grantor = requireBudgetGrantor(user);
  if (!grantor.ok) return grantor;
  if (!confirmed || projectIds.length === 0 || projectIds.length > EXPENSES_CLEAR_LIMIT) {
    return { ok: false as const, error: "invalid_input" as const, status: 400 };
  }
  const unique = [...new Set(projectIds)];
  const clearedAt = new Date().toISOString();
  const cleared: string[] = [];
  const notFound: string[] = [];
  for (const projectId of unique) {
    const live = await ownedProjectOrNull(user.uid, projectId);
    const ref = budgetDoc(projectId);
    const snapshot = await ref.get();
    if (snapshot.exists && snapshot.get("ownerUid") !== user.uid) {
      notFound.push(projectId);
      continue;
    }
    if (!live && !snapshot.exists) {
      notFound.push(projectId);
      continue;
    }
    const archive = isCompactArchive(snapshot.get("expenseArchive"))
      ? emptiedExpenseArchive(snapshot.get("expenseArchive") as CompactExpenseArchive, clearedAt)
      : undefined;
    await ref.set(
      {
        ownerUid: user.uid,
        projectId,
        expensesClearedAt: clearedAt,
        updatedAt: FieldValue.serverTimestamp(),
        ...(archive ? { expenseArchive: archive } : {}),
      },
      { merge: true },
    );
    cleared.push(projectId);
  }
  return { ok: true as const, clearedAt, cleared, notFound };
}
