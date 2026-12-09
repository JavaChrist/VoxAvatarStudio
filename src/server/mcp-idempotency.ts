import "server-only";
import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "./firebase-admin";

const ops = () => adminDb().collection("mcpIdempotency");

function opId(uid: string, assistantId: string, clientOperationId: string): string {
  return createHash("sha256").update(`${uid}:${assistantId}:${clientOperationId}`).digest("hex").slice(0, 40);
}

export async function recallMcpOperation(
  uid: string,
  assistantId: string,
  clientOperationId: string,
): Promise<{ tool: string; resource: string | null; result: unknown } | null> {
  const snap = await ops().doc(opId(uid, assistantId, clientOperationId)).get();
  if (!snap.exists || snap.get("ownerUid") !== uid) return null;
  return {
    tool: String(snap.get("tool") ?? ""),
    resource: typeof snap.get("resource") === "string" ? snap.get("resource") : null,
    result: snap.get("result") ?? null,
  };
}

export async function rememberMcpOperation(
  uid: string,
  assistantId: string,
  clientOperationId: string,
  tool: string,
  resource: string | null,
  result: unknown,
): Promise<void> {
  await ops().doc(opId(uid, assistantId, clientOperationId)).set({
    ownerUid: uid,
    assistantId,
    clientOperationId,
    tool,
    resource,
    result,
    createdAt: FieldValue.serverTimestamp(),
  });
}
