import "server-only";
import type { McpIdentity } from "./mcp-context";

const SENSITIVE = /authorization|bearer|token|secret|api[_-]?key|private[_-]?key/i;

export function mcpSafeMeta(value: unknown): unknown {
  if (typeof value === "string") {
    if (SENSITIVE.test(value) || value.length > 500) return "[redacted]";
    return value;
  }
  if (Array.isArray(value)) return value.map(mcpSafeMeta);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        SENSITIVE.test(key) ? "[redacted]" : mcpSafeMeta(nested),
      ]),
    );
  }
  return value;
}

export function logMcpCall(identity: McpIdentity, tool: string, extra: Record<string, unknown> = {}): void {
  console.info(
    "[mcp]",
    mcpSafeMeta({
      assistantId: identity.assistantId,
      uid: identity.uid,
      tool,
      at: extra.at ?? new Date().toISOString(),
      ...extra,
    }),
  );
}
