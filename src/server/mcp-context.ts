import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { McpScope } from "@/features/mcp/tools";

export interface McpIdentity {
  uid: string;
  email: string;
  assistantId: string;
  scopes: McpScope[];
}

const storage = new AsyncLocalStorage<McpIdentity>();

export function runWithMcpIdentity<T>(identity: McpIdentity, fn: () => T): T {
  return storage.run(identity, fn);
}

export function mcpIdentity(): McpIdentity {
  const current = storage.getStore();
  if (!current) throw new Error("Identité MCP absente");
  return current;
}
