import "server-only";
import { mcpOriginAllowed, parseAllowedOrigins } from "@/features/mcp/origin";
import { MCP_SCOPE, type McpScope } from "@/features/mcp/tools";
import { mcpAndRestSecretsConflict, mcpRevokedFlag, tokensMatch } from "@/features/mcp/token";
import { bearerToken } from "./api-token";
import { allowedEmails } from "./env";
import { adminAuth } from "./firebase-admin";
import type { McpIdentity } from "./mcp-context";

export function looksLikeMcpToken(token: string): boolean {
  const expected = process.env.VOX_MCP_TOKEN?.trim();
  if (!expected) return false;
  return tokensMatch(token, expected);
}

export function isConfiguredMcpToken(token: string): boolean {
  if (!looksLikeMcpToken(token)) return false;
  if (mcpAndRestSecretsConflict(process.env.VOX_MCP_TOKEN, process.env.VOX_API_TOKEN)) return false;
  if (mcpRevokedFlag(process.env.VOX_MCP_REVOKED)) return false;
  return true;
}

export async function resolveMcpIdentity(token: string): Promise<McpIdentity | null> {
  if (!isConfiguredMcpToken(token)) return null;
  const uid = process.env.VOX_MCP_UID?.trim();
  const assistantId = process.env.VOX_MCP_ASSISTANT_ID?.trim() || "default";
  if (!uid || !/^[A-Za-z0-9_-]{1,128}$/.test(assistantId)) return null;
  try {
    const user = await adminAuth().getUser(uid);
    const email = user.email?.toLowerCase();
    if (user.disabled || !email || !allowedEmails().has(email)) return null;
    const scopes: McpScope[] = [MCP_SCOPE.read];
    return { uid, email, assistantId, scopes };
  } catch {
    return null;
  }
}

export async function authenticateMcpRequest(request: Request): Promise<{ ok: true; identity: McpIdentity } | { ok: false; status: 401 | 403; error: string }> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return { ok: false, status: 401, error: "unauthorized" };
  if (tokensMatch(token, process.env.VOX_API_TOKEN?.trim() ?? "")) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  const identity = await resolveMcpIdentity(token);
  if (!identity) return { ok: false, status: 401, error: "unauthorized" };
  if (!identity.scopes.includes(MCP_SCOPE.read)) return { ok: false, status: 403, error: "forbidden" };
  return { ok: true, identity };
}

export function mcpRequestOriginAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;
  const extras = [
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//, "")}` : "",
    process.env.VOX_MCP_PUBLIC_ORIGIN?.trim() ?? "",
  ];
  const allowed = parseAllowedOrigins(process.env.VOX_MCP_ALLOWED_ORIGINS, extras);
  return mcpOriginAllowed(origin, allowed, requestOrigin);
}

export function mcpUnauthorizedResponse(status: 401 | 403, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
