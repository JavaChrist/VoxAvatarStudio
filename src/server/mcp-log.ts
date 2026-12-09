import "server-only";
import { mcpSafeMeta } from "@/features/mcp/redact";
import type { McpIdentity } from "./mcp-context";

export { mcpSafeMeta };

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
