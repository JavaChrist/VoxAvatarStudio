import { MCP_SCOPE, type McpScope } from "./tools.ts";

const KNOWN = new Set<string>(Object.values(MCP_SCOPE));

/** Scopes du jeton principal. Défaut : lecture seule. `mcp.execute` est toujours retiré. */
export function parseMcpScopes(raw: string | undefined): McpScope[] {
  const tokens = (raw ?? "")
    .split(/[,\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const selected = tokens.filter((value): value is McpScope => KNOWN.has(value) && value !== MCP_SCOPE.execute);
  if (!selected.includes(MCP_SCOPE.read)) selected.unshift(MCP_SCOPE.read);
  return [...new Set(selected)];
}

export function hasMcpWrite(scopes: readonly McpScope[]): boolean {
  return scopes.includes(MCP_SCOPE.write);
}

export const READ_ONLY_SCOPES: McpScope[] = [MCP_SCOPE.read];
export const READ_WRITE_SCOPES: McpScope[] = [MCP_SCOPE.read, MCP_SCOPE.write];
