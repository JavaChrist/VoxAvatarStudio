import { MCP_SCOPE } from "../tools.ts";
import { mcpAndRestSecretsConflict } from "../token.ts";
import { sha256Hex } from "./crypto.ts";

export const OAUTH_SECRET_MIN = 32;
export const CODE_TTL_S = 5 * 60;
export const ACCESS_TTL_S = 60 * 60;
export const REFRESH_TTL_S = 30 * 24 * 60 * 60;
export const CLIENT_TTL_S = 365 * 24 * 60 * 60;
export const CIMD_TIMEOUT_MS = 5000;
export const CIMD_MAX_BYTES = 64 * 1024;

export const TRUSTED_OAUTH_HOSTS = new Set(["chatgpt.com", "claude.ai"]);
export const TRUSTED_OAUTH_ORIGINS = ["https://chatgpt.com", "https://claude.ai"] as const;

export function oauthSecret(): string | null {
  const secret = process.env.VOX_MCP_OAUTH_SECRET?.trim() ?? "";
  if (secret.length < OAUTH_SECRET_MIN) return null;
  if (mcpAndRestSecretsConflict(secret, process.env.VOX_API_TOKEN)) return null;
  if (mcpAndRestSecretsConflict(secret, process.env.VOX_MCP_TOKEN)) return null;
  if (mcpAndRestSecretsConflict(secret, process.env.VOX_MCP_WRITE_TOKEN)) return null;
  return secret;
}

export function oauthGrantorUid(): string | null {
  const uid = process.env.VOX_MCP_UID?.trim() ?? "";
  return uid || null;
}

export function mcpPublicOrigin(request: Request): string {
  const configured = process.env.VOX_MCP_PUBLIC_ORIGIN?.trim().replace(/\/$/, "");
  if (configured) return configured;
  const vercel = process.env.VERCEL_URL?.trim().replace(/^https?:\/\//, "");
  if (vercel) return `https://${vercel}`;
  return new URL(request.url).origin;
}

export function mcpResourceUrl(origin: string): string {
  return `${origin.replace(/\/$/, "")}/api/mcp`;
}

export function canonicalResource(value: string, origin: string): string | null {
  const expected = mcpResourceUrl(origin);
  try {
    const url = new URL(value);
    url.hash = "";
    const normalized = url.toString().replace(/\/$/, "");
    if (normalized.toLowerCase() === expected.toLowerCase()) return expected;
    return null;
  } catch {
    return null;
  }
}

export function oauthAssistantId(clientId: string): string {
  return `oauth-${sha256Hex(clientId).slice(0, 16)}`;
}

export const OAUTH_SCOPES = [MCP_SCOPE.read, MCP_SCOPE.write] as const;
