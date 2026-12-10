import { mcpExecuteRegistrationAllowed, parseMcpScopes } from "../scopes.ts";
import { MCP_SCOPE, type McpScope } from "../tools.ts";
import { ACCESS_TTL_S, CLIENT_TTL_S, CODE_TTL_S, REFRESH_TTL_S } from "./config.ts";
import { signHs256Jwt, verifyHs256Jwt } from "./crypto.ts";

export function parseRequestedOAuthScopes(raw: string | null): McpScope[] | null {
  const text = raw?.trim() ?? "";
  if (!text) return [MCP_SCOPE.read, MCP_SCOPE.write];
  const tokens = text.split(/[,\s]+/).filter(Boolean);
  if (tokens.includes(MCP_SCOPE.execute) && !mcpExecuteRegistrationAllowed()) return null;
  const known = new Set<string>(Object.values(MCP_SCOPE));
  const unknown = tokens.filter((token) => !known.has(token) && token !== "offline_access" && token !== "openid");
  if (unknown.length > 0) return null;
  const parsed = parseMcpScopes(text);
  if (!parsed.includes(MCP_SCOPE.read)) return null;
  return parsed;
}

/** Champ POST du consentement execute. Jamais lu depuis le `scope` OAuth du client. */
export const OAUTH_EXECUTE_CONSENT_FIELD = "grant_execute";

export function oauthExecuteConsentGranted(raw: string | null | undefined): boolean {
  return raw === "1";
}

/**
 * Scopes du grant : demande client moins mcp.execute, plus execute seulement si Christian a coché.
 * Compatible ChatGPT qui n'envoie que read+write (ou rien).
 */
export function scopesAfterOauthConsent(requested: readonly McpScope[], consentExecute: boolean): McpScope[] {
  const granted: McpScope[] = requested.filter((scope) => scope !== MCP_SCOPE.execute);
  if (!granted.includes(MCP_SCOPE.read)) granted.unshift(MCP_SCOPE.read);
  if (consentExecute && mcpExecuteRegistrationAllowed() && !granted.includes(MCP_SCOPE.execute)) {
    granted.push(MCP_SCOPE.execute);
  }
  return [...new Set(granted)];
}

export async function signOauthClient(
  secret: string,
  issuer: string,
  input: { redirectUris: string[]; name: string; authMethod: "none" | "client_secret_post"; secretHash?: string },
): Promise<string> {
  return signHs256Jwt(
    secret,
    {
      typ: "vox-oauth-client",
      sub: "client",
      iss: issuer,
      aud: issuer,
      redirectUris: input.redirectUris,
      name: input.name,
      authMethod: input.authMethod,
      secretHash: input.secretHash,
    },
    CLIENT_TTL_S,
  );
}

export async function signOauthCode(
  secret: string,
  issuer: string,
  input: { clientId: string; redirectUri: string; challenge: string; scopes: McpScope[]; resource: string; uid: string },
): Promise<string> {
  return signHs256Jwt(
    secret,
    {
      typ: "vox-oauth-code",
      sub: input.uid,
      iss: issuer,
      aud: input.resource,
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      challenge: input.challenge,
      scopes: input.scopes,
      resource: input.resource,
    },
    CODE_TTL_S,
  );
}

export async function signAccessToken(
  secret: string,
  issuer: string,
  input: { uid: string; scopes: McpScope[]; resource: string; grantId: string; clientId: string },
): Promise<string> {
  return signHs256Jwt(
    secret,
    {
      typ: "vox-mcp-access",
      sub: input.uid,
      iss: issuer,
      aud: input.resource,
      scopes: input.scopes,
      gid: input.grantId,
      cid: input.clientId,
    },
    ACCESS_TTL_S,
  );
}

export async function signRefreshToken(
  secret: string,
  issuer: string,
  input: { uid: string; scopes: McpScope[]; resource: string; clientId: string; grantId: string; rotation: number },
): Promise<string> {
  return signHs256Jwt(
    secret,
    {
      typ: "vox-mcp-refresh",
      sub: input.uid,
      iss: issuer,
      aud: input.resource,
      scopes: input.scopes,
      clientId: input.clientId,
      resource: input.resource,
      gid: input.grantId,
      rot: input.rotation,
    },
    REFRESH_TTL_S,
  );
}

export function readOauthClient(
  secret: string,
  issuer: string,
  clientId: string,
): { redirectUris: string[]; authMethod: string; secretHash?: string; name: string } | null {
  const payload = verifyHs256Jwt(secret, clientId, { issuer, audience: issuer });
  if (!payload || payload.typ !== "vox-oauth-client" || !Array.isArray(payload.redirectUris)) return null;
  return {
    redirectUris: payload.redirectUris.filter((item): item is string => typeof item === "string"),
    authMethod: typeof payload.authMethod === "string" ? payload.authMethod : "none",
    secretHash: typeof payload.secretHash === "string" ? payload.secretHash : undefined,
    name: typeof payload.name === "string" ? payload.name : "VoxAvatarStudio",
  };
}

export function readOauthCode(
  secret: string,
  issuer: string,
  code: string,
  resource: string,
): { uid: string; clientId: string; redirectUri: string; challenge: string; scopes: McpScope[]; jti: string } | null {
  const payload = verifyHs256Jwt(secret, code, { issuer, audience: resource });
  if (!payload || payload.typ !== "vox-oauth-code" || typeof payload.sub !== "string" || typeof payload.jti !== "string") {
    return null;
  }
  const scopes = Array.isArray(payload.scopes) ? parseRequestedOAuthScopes(payload.scopes.join(" ")) : null;
  if (!scopes || typeof payload.clientId !== "string" || typeof payload.redirectUri !== "string" || typeof payload.challenge !== "string") {
    return null;
  }
  return {
    uid: payload.sub,
    clientId: payload.clientId,
    redirectUri: payload.redirectUri,
    challenge: payload.challenge,
    scopes,
    jti: payload.jti,
  };
}

export function readAccessToken(
  secret: string,
  issuer: string,
  token: string,
  resource: string,
  allowedUid: string,
): { uid: string; scopes: McpScope[]; grantId: string; clientId: string } | null {
  const payload = verifyHs256Jwt(secret, token, { issuer, audience: resource });
  if (!payload || payload.typ !== "vox-mcp-access" || payload.sub !== allowedUid) return null;
  if (typeof payload.gid !== "string" || typeof payload.cid !== "string") return null;
  const scopes = Array.isArray(payload.scopes) ? parseRequestedOAuthScopes(payload.scopes.join(" ")) : null;
  if (!scopes) return null;
  return { uid: allowedUid, scopes, grantId: payload.gid, clientId: payload.cid };
}

export function readRefreshToken(
  secret: string,
  issuer: string,
  token: string,
  resource: string,
  allowedUid: string,
): { uid: string; scopes: McpScope[]; clientId: string; grantId: string; rotation: number } | null {
  const payload = verifyHs256Jwt(secret, token, { issuer, audience: resource });
  if (!payload || payload.typ !== "vox-mcp-refresh" || payload.sub !== allowedUid || typeof payload.clientId !== "string") {
    return null;
  }
  if (typeof payload.gid !== "string" || !Number.isInteger(payload.rot) || (payload.rot as number) < 1) return null;
  const scopes = Array.isArray(payload.scopes) ? parseRequestedOAuthScopes(payload.scopes.join(" ")) : null;
  if (!scopes) return null;
  return { uid: allowedUid, scopes, clientId: payload.clientId, grantId: payload.gid, rotation: payload.rot as number };
}
