import { CIMD_MAX_BYTES, CIMD_TIMEOUT_MS } from "./config.ts";
import { readOauthClient } from "./tokens.ts";
import { safeRedirect, trustedHttps } from "./redirect.ts";

export interface ResolvedClient {
  redirectUris: string[];
  authMethod: string;
  secretHash?: string;
  name: string;
}

async function limitedText(response: Response, maxBytes: number): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchClientDocument(clientId: string): Promise<Record<string, unknown> | null> {
  try {
    if (!trustedHttps(new URL(clientId))) return null;
    const response = await fetch(clientId, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
    });
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return null;
    const text = await limitedText(response, CIMD_MAX_BYTES);
    if (text === null) return null;
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function resolveClient(secret: string, issuer: string, clientId: string): Promise<ResolvedClient | null> {
  if (!clientId) return null;
  if (clientId.startsWith("https://")) {
    const body = await fetchClientDocument(clientId);
    if (!body || body.client_id !== clientId || !Array.isArray(body.redirect_uris)) return null;
    const redirectUris = body.redirect_uris.filter((item): item is string => typeof item === "string" && safeRedirect(item));
    if (redirectUris.length === 0) return null;
    return {
      redirectUris,
      authMethod: body.token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none",
      name: typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "ChatGPT",
    };
  }
  return readOauthClient(secret, issuer, clientId);
}
