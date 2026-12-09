import { createHash } from "node:crypto";

export const MCP_IDEMPOTENCY_PENDING_MS = 60_000;

export type McpIdempotencyStatus = "pending" | "completed";

export interface McpIdempotencyRecord {
  ownerUid: string;
  assistantId: string;
  tool: string;
  clientOperationId: string;
  fingerprint: string;
  status: McpIdempotencyStatus;
  resource: string | null;
  result: unknown;
  updatedAtMs: number;
}

export type McpIdempotencyDecision =
  | { kind: "claimed" }
  | { kind: "replay"; result: unknown; resource: string | null }
  | { kind: "conflict" }
  | { kind: "in_progress" }
  | { kind: "forbidden" };

export function mcpOperationDocId(uid: string, assistantId: string, tool: string, clientOperationId: string): string {
  return createHash("sha256").update(`${uid}:${assistantId}:${tool}:${clientOperationId}`).digest("hex").slice(0, 40);
}

export function mcpRequestFingerprint(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableStringify(nested)}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

export function decideMcpIdempotencyClaim(
  existing: McpIdempotencyRecord | null,
  request: { uid: string; assistantId: string; tool: string; fingerprint: string; nowMs: number },
): McpIdempotencyDecision {
  if (!existing) return { kind: "claimed" };
  if (existing.ownerUid !== request.uid) return { kind: "forbidden" };
  if (existing.assistantId !== request.assistantId || existing.tool !== request.tool) return { kind: "forbidden" };
  if (existing.fingerprint !== request.fingerprint) return { kind: "conflict" };
  if (existing.status === "completed") {
    return { kind: "replay", result: existing.result, resource: existing.resource };
  }
  if (request.nowMs - existing.updatedAtMs >= MCP_IDEMPOTENCY_PENDING_MS) return { kind: "claimed" };
  return { kind: "in_progress" };
}

export function decideMcpIdempotencyComplete(
  existing: McpIdempotencyRecord | null,
  request: { uid: string; fingerprint: string },
): "write" | "replay" | "conflict" | "missing" {
  if (!existing || existing.ownerUid !== request.uid) return "missing";
  if (existing.fingerprint !== request.fingerprint) return "conflict";
  if (existing.status === "completed") return "replay";
  return "write";
}

export function decideMcpIdempotencyAbort(
  existing: McpIdempotencyRecord | null,
  request: { uid: string; fingerprint: string },
): boolean {
  return Boolean(
    existing &&
      existing.ownerUid === request.uid &&
      existing.fingerprint === request.fingerprint &&
      existing.status === "pending",
  );
}
