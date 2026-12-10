import { MCP_SCOPE, type McpScope } from "./tools.ts";

const KNOWN = new Set<string>(Object.values(MCP_SCOPE));

/**
 * Enregistrement des outils execute. Activé 01D.2 après validation Christian + Léo.
 * VOX_MCP_SCOPES=mcp.execute n'élargit le jeton write que si ce drapeau est vrai.
 */
export function mcpExecuteRegistrationAllowed(): boolean {
  return true;
}

/** Scopes du jeton principal. Défaut : lecture seule. `mcp.execute` retiré tant que l'enregistrement est interdit. */
export function parseMcpScopes(raw: string | undefined): McpScope[] {
  const tokens = (raw ?? "")
    .split(/[,\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const allowExecute = mcpExecuteRegistrationAllowed();
  const selected = tokens.filter(
    (value): value is McpScope => KNOWN.has(value) && (value !== MCP_SCOPE.execute || allowExecute),
  );
  if (!selected.includes(MCP_SCOPE.read)) selected.unshift(MCP_SCOPE.read);
  return [...new Set(selected)];
}

export function hasMcpWrite(scopes: readonly McpScope[]): boolean {
  return scopes.includes(MCP_SCOPE.write);
}

/** Faux tant que l'enregistrement est interdit, même si un jeton liste mcp.execute. */
export function hasMcpExecute(scopes?: readonly McpScope[]): boolean {
  if (!mcpExecuteRegistrationAllowed() || !scopes) return false;
  return scopes.includes(MCP_SCOPE.execute);
}

export const READ_ONLY_SCOPES: McpScope[] = [MCP_SCOPE.read];
export const READ_WRITE_SCOPES: McpScope[] = [MCP_SCOPE.read, MCP_SCOPE.write];
export const READ_WRITE_EXECUTE_SCOPES: McpScope[] = [MCP_SCOPE.read, MCP_SCOPE.write, MCP_SCOPE.execute];

/**
 * Jeton principal : jamais mcp.execute (même si VOX_MCP_SCOPES le liste).
 * Jeton write : read+write, plus execute seulement si l'enregistrement est autorisé
 * et que VOX_MCP_SCOPES contient mcp.execute.
 */
export function scopesForStaticGrant(grant: "read" | "write", rawScopes: string | undefined): McpScope[] {
  if (grant === "write") {
    const scopes: McpScope[] = [...READ_WRITE_SCOPES];
    if (mcpExecuteRegistrationAllowed() && parseMcpScopes(rawScopes).includes(MCP_SCOPE.execute)) {
      scopes.push(MCP_SCOPE.execute);
    }
    return scopes;
  }
  return parseMcpScopes(rawScopes).filter((scope) => scope !== MCP_SCOPE.execute);
}
