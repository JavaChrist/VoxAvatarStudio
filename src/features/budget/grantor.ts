import { createHash } from "node:crypto";

/**
 * Grantor budgétaire = uid Firebase déjà nommé `VOX_MCP_UID` (Christian).
 * Une session Studio d'un autre compte allowlist ne suffit pas.
 * Aucune variable nouvelle.
 */
export function isBudgetGrantor(sessionUid: string, configuredGrantorUid: string | undefined): boolean {
  const grantor = configuredGrantorUid?.trim() ?? "";
  const uid = sessionUid.trim();
  if (!grantor || !uid) return false;
  return uid === grantor;
}

export function budgetRequestDocId(ownerUid: string, projectId: string, clientOperationId: string): string {
  return createHash("sha256").update(`${ownerUid}:${projectId}:${clientOperationId}`).digest("hex").slice(0, 40);
}

export function assertsSameOwner(recordOwnerUid: string, callerUid: string): boolean {
  return Boolean(recordOwnerUid && callerUid && recordOwnerUid === callerUid);
}
