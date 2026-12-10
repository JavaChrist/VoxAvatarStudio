import "server-only";
import { oauthAssistantId, mcpPublicOrigin, mcpResourceUrl, oauthGrantorUid, oauthSecret, TRUSTED_OAUTH_ORIGINS } from "@/features/mcp/oauth/config";
import { shouldAdvertiseOauthChallenge } from "@/features/mcp/oauth/challenge";
import { oauthWwwAuthenticate } from "@/features/mcp/oauth/metadata";
import { peekJwtPayload } from "@/features/mcp/oauth/crypto";
import { readAccessToken } from "@/features/mcp/oauth/tokens";
import { mcpOriginAllowed, parseAllowedOrigins } from "@/features/mcp/origin";
import { parseMcpScopes, READ_WRITE_SCOPES } from "@/features/mcp/scopes";
import { MCP_SCOPE, type McpScope } from "@/features/mcp/tools";
import { classifyStaticMcpAuth, MCP_ASSISTANT_ID_RE } from "@/features/mcp/static-auth";
import { MCP_TOKEN_MIN_LENGTH, mcpAndRestSecretsConflict, mcpRevokedFlag, tokensMatch } from "@/features/mcp/token";
import { bearerToken } from "./api-token";
import { allowedEmails } from "./env";
import { adminAuth } from "./firebase-admin";
import type { McpIdentity } from "./mcp-context";
import { firestoreGrantStore } from "./mcp-oauth-grants";

export function looksLikePrimaryMcpToken(token: string): boolean {
  const expected = process.env.VOX_MCP_TOKEN?.trim();
  if (!expected) return false;
  return tokensMatch(token, expected);
}

export function looksLikeWriteMcpToken(token: string): boolean {
  const expected = process.env.VOX_MCP_WRITE_TOKEN?.trim();
  if (!expected) return false;
  return tokensMatch(token, expected);
}

export function looksLikeMcpAccessJwt(token: string): boolean {
  return peekJwtPayload(token)?.typ === "vox-mcp-access";
}

export function looksLikeMcpToken(token: string): boolean {
  return looksLikePrimaryMcpToken(token) || looksLikeWriteMcpToken(token) || looksLikeMcpAccessJwt(token);
}

function secretsConflict(): boolean {
  const rest = process.env.VOX_API_TOKEN;
  const primary = process.env.VOX_MCP_TOKEN;
  const write = process.env.VOX_MCP_WRITE_TOKEN;
  if (mcpAndRestSecretsConflict(primary, rest)) return true;
  if (mcpAndRestSecretsConflict(write, rest)) return true;
  // TOKEN === WRITE : un seul Bearer 21 outils (état Production constaté). Couper tout MCP serait pire.
  return false;
}

export function isConfiguredMcpToken(token: string): boolean {
  if (!looksLikePrimaryMcpToken(token) && !looksLikeWriteMcpToken(token)) return false;
  if (secretsConflict()) return false;
  if (mcpRevokedFlag(process.env.VOX_MCP_REVOKED)) return false;
  return true;
}

function scopesForToken(token: string): McpScope[] {
  if (looksLikeWriteMcpToken(token)) return [...READ_WRITE_SCOPES];
  return parseMcpScopes(process.env.VOX_MCP_SCOPES);
}

function envTokenConfigured(value: string | undefined): boolean {
  return (value?.trim().length ?? 0) >= MCP_TOKEN_MIN_LENGTH;
}

function logStaticUnauthorized(reason: string, method: string): void {
  console.info("[mcp] unauthorized", { reason, method });
}

async function identityForUid(uid: string, assistantId: string, scopes: McpScope[]): Promise<McpIdentity | null> {
  if (!uid || !MCP_ASSISTANT_ID_RE.test(assistantId)) return null;
  try {
    const user = await adminAuth().getUser(uid);
    const email = user.email?.toLowerCase();
    if (user.disabled || !email || !allowedEmails().has(email)) return null;
    return { uid, email, assistantId, scopes };
  } catch {
    return null;
  }
}

export function classifyPresentedStaticToken(token: string) {
  const primary = process.env.VOX_MCP_TOKEN;
  const write = process.env.VOX_MCP_WRITE_TOKEN;
  const rest = process.env.VOX_API_TOKEN;
  return classifyStaticMcpAuth({
    primaryConfigured: envTokenConfigured(primary),
    writeConfigured: envTokenConfigured(write),
    matchesPrimary: looksLikePrimaryMcpToken(token),
    matchesWrite: looksLikeWriteMcpToken(token),
    restConflictsPrimary: mcpAndRestSecretsConflict(primary, rest),
    restConflictsWrite: mcpAndRestSecretsConflict(write, rest),
    revoked: mcpRevokedFlag(process.env.VOX_MCP_REVOKED),
    uidConfigured: Boolean(process.env.VOX_MCP_UID?.trim()),
    assistantId: process.env.VOX_MCP_ASSISTANT_ID?.trim() || "default",
  });
}

export async function resolveMcpIdentity(token: string): Promise<McpIdentity | null> {
  if (!isConfiguredMcpToken(token)) return null;
  const uid = process.env.VOX_MCP_UID?.trim();
  const assistantId = process.env.VOX_MCP_ASSISTANT_ID?.trim() || "default";
  if (!uid) return null;
  return identityForUid(uid, assistantId, scopesForToken(token));
}

async function resolveOauthIdentity(token: string, request: Request): Promise<McpIdentity | null> {
  if (mcpRevokedFlag(process.env.VOX_MCP_REVOKED)) return null;
  const secret = oauthSecret();
  const uid = oauthGrantorUid();
  if (!secret || !uid || !looksLikeMcpAccessJwt(token)) return null;
  const origin = mcpPublicOrigin(request);
  const resource = mcpResourceUrl(origin);
  const claims = readAccessToken(secret, origin, token, resource, uid);
  if (!claims || !claims.scopes.includes(MCP_SCOPE.read)) return null;
  const active = await firestoreGrantStore().active(claims.grantId, uid);
  if (!active) return null;
  return identityForUid(uid, oauthAssistantId(claims.clientId), claims.scopes);
}

export async function authenticateMcpRequest(
  request: Request,
): Promise<{ ok: true; identity: McpIdentity } | { ok: false; status: 401 | 403; error: string }> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return { ok: false, status: 401, error: "unauthorized" };
  if (tokensMatch(token, process.env.VOX_API_TOKEN?.trim() ?? "")) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  const staticClass = classifyPresentedStaticToken(token);
  let staticIdentity: McpIdentity | null = null;
  if (staticClass === "ok") {
    staticIdentity = await resolveMcpIdentity(token);
    if (!staticIdentity && !looksLikeMcpAccessJwt(token)) {
      logStaticUnauthorized("identity_error", request.method);
    }
  } else if (!looksLikeMcpAccessJwt(token)) {
    logStaticUnauthorized(staticClass, request.method);
  }
  const identity = staticIdentity ?? (await resolveOauthIdentity(token, request));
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
    ...TRUSTED_OAUTH_ORIGINS,
  ];
  const allowed = parseAllowedOrigins(process.env.VOX_MCP_ALLOWED_ORIGINS, extras);
  return mcpOriginAllowed(origin, allowed, requestOrigin);
}

export function mcpUnauthorizedResponse(status: 401 | 403, error: string, request?: Request): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-expose-headers": "WWW-Authenticate",
  };
  if (request && oauthSecret()) {
    const presented = bearerToken(request.headers.get("authorization"));
    if (shouldAdvertiseOauthChallenge(request.method, Boolean(presented), Boolean(presented && looksLikeMcpAccessJwt(presented)))) {
      const origin = mcpPublicOrigin(request);
      headers["www-authenticate"] =
        status === 403
          ? oauthWwwAuthenticate(origin, {
              error: "insufficient_scope",
              description: "mcp.write is required",
              scope: "mcp.read mcp.write",
            })
          : oauthWwwAuthenticate(origin, {
              error: "invalid_token",
              description: "Authentication required",
            });
    }
  }
  return new Response(JSON.stringify({ error }), { status, headers });
}
