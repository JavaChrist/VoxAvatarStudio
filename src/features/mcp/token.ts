import { createHash, timingSafeEqual } from "node:crypto";

export const MCP_TOKEN_MIN_LENGTH = 32;

export const digestToken = (value: string) => createHash("sha256").update(value).digest();

export function tokensMatch(received: string, expected: string): boolean {
  if (!expected || expected.length < MCP_TOKEN_MIN_LENGTH) return false;
  if (!received) return false;
  const left = digestToken(received);
  const right = digestToken(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Un même secret ne peut pas servir à la fois au REST et au MCP. */
export function mcpAndRestSecretsConflict(mcpToken: string | undefined, restToken: string | undefined): boolean {
  const mcp = mcpToken?.trim() ?? "";
  const rest = restToken?.trim() ?? "";
  if (mcp.length < MCP_TOKEN_MIN_LENGTH || rest.length < MCP_TOKEN_MIN_LENGTH) return false;
  return tokensMatch(mcp, rest);
}

export function mcpRevokedFlag(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}
