import "server-only";
import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import {
  decideMcpIdempotencyAbort,
  decideMcpIdempotencyClaim,
  decideMcpIdempotencyComplete,
  mcpOperationDocId,
  type McpIdempotencyDecision,
  type McpIdempotencyRecord,
} from "@/features/mcp/idempotency";
import { adminDb } from "./firebase-admin";

const ops = () => adminDb().collection("mcpIdempotency");

function toRecord(id: string, data: DocumentData | undefined): McpIdempotencyRecord | null {
  if (!data || typeof data.ownerUid !== "string") return null;
  const updatedAt = data.updatedAt;
  const updatedAtMs =
    updatedAt && typeof updatedAt.toMillis === "function"
      ? updatedAt.toMillis()
      : typeof data.updatedAtMs === "number"
        ? data.updatedAtMs
        : 0;
  return {
    ownerUid: data.ownerUid,
    assistantId: typeof data.assistantId === "string" ? data.assistantId : "",
    tool: typeof data.tool === "string" ? data.tool : "",
    clientOperationId: typeof data.clientOperationId === "string" ? data.clientOperationId : id,
    fingerprint: typeof data.fingerprint === "string" ? data.fingerprint : "",
    status: data.status === "completed" ? "completed" : "pending",
    resource: typeof data.resource === "string" ? data.resource : null,
    result: data.result ?? null,
    updatedAtMs,
  };
}

export async function claimMcpOperation(input: {
  uid: string;
  assistantId: string;
  tool: string;
  clientOperationId: string;
  fingerprint: string;
}): Promise<McpIdempotencyDecision & { resourceId: string }> {
  const resourceId = mcpOperationDocId(input.uid, input.assistantId, input.tool, input.clientOperationId);
  const ref = ops().doc(resourceId);
  let decision: McpIdempotencyDecision = { kind: "claimed" };
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    decision = decideMcpIdempotencyClaim(toRecord(snapshot.id, snapshot.data()), {
      uid: input.uid,
      assistantId: input.assistantId,
      tool: input.tool,
      fingerprint: input.fingerprint,
      nowMs: Date.now(),
    });
    if (decision.kind !== "claimed") return;
    transaction.set(ref, {
      ownerUid: input.uid,
      assistantId: input.assistantId,
      tool: input.tool,
      clientOperationId: input.clientOperationId,
      fingerprint: input.fingerprint,
      status: "pending",
      resource: resourceId,
      result: null,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return { ...decision, resourceId };
}

export async function completeMcpOperation(input: {
  uid: string;
  assistantId: string;
  tool: string;
  clientOperationId: string;
  fingerprint: string;
  resource: string | null;
  result: unknown;
}): Promise<{ kind: "ok" | "conflict" | "missing" }> {
  const resourceId = mcpOperationDocId(input.uid, input.assistantId, input.tool, input.clientOperationId);
  const ref = ops().doc(resourceId);
  let kind: "ok" | "conflict" | "missing" = "missing";
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const decision = decideMcpIdempotencyComplete(toRecord(snapshot.id, snapshot.data()), {
      uid: input.uid,
      fingerprint: input.fingerprint,
    });
    if (decision === "conflict") {
      kind = "conflict";
      return;
    }
    if (decision === "missing") {
      kind = "missing";
      return;
    }
    if (decision === "replay") {
      kind = "ok";
      return;
    }
    transaction.update(ref, {
      status: "completed",
      resource: input.resource ?? resourceId,
      result: input.result,
      updatedAt: FieldValue.serverTimestamp(),
    });
    kind = "ok";
  });
  return { kind };
}

export async function abortMcpOperation(input: {
  uid: string;
  assistantId: string;
  tool: string;
  clientOperationId: string;
  fingerprint: string;
}): Promise<void> {
  const resourceId = mcpOperationDocId(input.uid, input.assistantId, input.tool, input.clientOperationId);
  const ref = ops().doc(resourceId);
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (
      !decideMcpIdempotencyAbort(toRecord(snapshot.id, snapshot.data()), {
        uid: input.uid,
        fingerprint: input.fingerprint,
      })
    ) {
      return;
    }
    transaction.delete(ref);
  });
}
