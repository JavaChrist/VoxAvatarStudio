import { ACCESS_TTL_S, canonicalResource, mcpPublicOrigin, mcpResourceUrl, oauthGrantorUid, oauthSecret } from "./config.ts";
import { pkceMatches, randomToken, sha256Base64Url, safeEqual } from "./crypto.ts";
import { resolveClient, type ResolvedClient } from "./clients.ts";
import { grantIdFor, type GrantOutcome, type GrantStore } from "./grants.ts";
import { clientIp, loginAttemptKey, type LoginGate } from "./login.ts";
import { jsonHeaders } from "./metadata.ts";
import { hostOf, redirectAllowed, safeRedirect } from "./redirect.ts";
import {
  oauthExecuteConsentGranted,
  OAUTH_EXECUTE_CONSENT_FIELD,
  parseRequestedOAuthScopes,
  readAccessToken,
  readOauthCode,
  readRefreshToken,
  scopesAfterOauthConsent,
  signAccessToken,
  signOauthClient,
  signOauthCode,
  signRefreshToken,
} from "./tokens.ts";
import type { McpScope } from "../tools.ts";

async function fields(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await request.json()) as Record<string, unknown>;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === "string") params.set(key, value);
      else if (Array.isArray(value)) {
        value.forEach((item) => {
          if (typeof item === "string") params.append(key, item);
        });
      }
    }
    return params;
  }
  return new URLSearchParams(await request.text());
}

function oauthReady(): { secret: string; uid: string } | Response {
  const secret = oauthSecret();
  const uid = oauthGrantorUid();
  if (!secret || !uid) {
    return Response.json({ error: "OAuth MCP n'est pas configuré." }, { status: 503, headers: jsonHeaders() });
  }
  return { secret, uid };
}

export async function registerClient(request: Request): Promise<Response> {
  const config = oauthReady();
  if (config instanceof Response) return config;
  const origin = mcpPublicOrigin(request);
  let body: { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown; scope?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "invalid_client_metadata" }, { status: 400, headers: jsonHeaders() });
  }
  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((item): item is string => typeof item === "string" && safeRedirect(item))
    : [];
  if (redirectUris.length === 0) {
    return Response.json({ error: "invalid_client_metadata" }, { status: 400, headers: jsonHeaders() });
  }
  const authMethod = body.token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none";
  const scopes = parseRequestedOAuthScopes(typeof body.scope === "string" ? body.scope : "mcp.read mcp.write");
  if (!scopes) return Response.json({ error: "invalid_client_metadata" }, { status: 400, headers: jsonHeaders() });
  const clientSecret = authMethod === "none" ? undefined : randomToken();
  const clientId = await signOauthClient(config.secret, origin, {
    redirectUris,
    name: typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "MCP",
    authMethod,
    secretHash: clientSecret ? sha256Base64Url(clientSecret) : undefined,
  });
  return Response.json(
    {
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: authMethod,
      scope: scopes.join(" "),
    },
    { headers: jsonHeaders() },
  );
}

export type AuthorizeInspection =
  | {
      ok: true;
      origin: string;
      redirectUri: string;
      scopes: McpScope[];
      host: string;
      query: URLSearchParams;
    }
  | { ok: false; kind: "redirect"; location: string }
  | { ok: false; kind: "page"; status: number; message: string };

export async function inspectAuthorize(request: Request): Promise<AuthorizeInspection> {
  const config = oauthReady();
  if (config instanceof Response) return { ok: false, kind: "page", status: 503, message: "OAuth MCP n'est pas configuré." };
  const origin = mcpPublicOrigin(request);
  const url = new URL(request.url);
  const query = request.method === "POST" ? await fields(request) : url.searchParams;
  const client = await resolveClient(config.secret, origin, query.get("client_id") ?? "");
  const redirectUri = query.get("redirect_uri") ?? "";
  if (!client || !safeRedirect(redirectUri) || !redirectAllowed(client.redirectUris, redirectUri)) {
    return { ok: false, kind: "page", status: 400, message: "Cette application n'est pas autorisée à recevoir le code." };
  }
  const scopes = parseRequestedOAuthScopes(query.get("scope"));
  const resourceRaw = query.get("resource");
  const resourceOk = !resourceRaw || canonicalResource(resourceRaw, origin);
  if (!scopes || query.get("code_challenge_method") !== "S256" || !query.get("code_challenge") || !resourceOk) {
    const location = new URL(redirectUri);
    location.searchParams.set("error", "invalid_request");
    location.searchParams.set("state", query.get("state") ?? "");
    location.searchParams.set("iss", origin);
    return { ok: false, kind: "redirect", location: location.toString() };
  }
  return { ok: true, origin, redirectUri, scopes, host: hostOf(redirectUri), query };
}

function redirectError(redirectUri: string, origin: string, error: string, state: string): Response {
  const location = new URL(redirectUri);
  location.searchParams.set("error", error);
  location.searchParams.set("state", state);
  location.searchParams.set("iss", origin);
  return new Response(null, {
    status: 302,
    headers: { location: location.toString(), "cache-control": "no-store" },
  });
}

/** N'ajoute que code/state/iss sur le redirect_uri déjà validé. Jamais d'autre hôte. */
export function authorizationCallbackUrl(
  redirectUri: string,
  input: { code: string; state: string; iss: string },
): string {
  const location = new URL(redirectUri);
  location.searchParams.set("code", input.code);
  location.searchParams.set("state", input.state);
  location.searchParams.set("iss", input.iss);
  return location.toString();
}

function authorizationSuccessResponse(request: Request, target: string): Response {
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("application/json")) {
    return Response.json({ redirect: target }, { headers: jsonHeaders() });
  }
  return new Response(null, {
    status: 302,
    headers: { location: target, "cache-control": "no-store" },
  });
}

export async function completeAuthorize(
  request: Request,
  verifyIdentity: (email: string, password: string) => Promise<boolean>,
  loginGate?: LoginGate,
): Promise<Response> {
  const config = oauthReady();
  if (config instanceof Response) return config;
  const inspection = await inspectAuthorize(request);
  if (!inspection.ok) {
    if (inspection.kind === "redirect") return Response.redirect(inspection.location);
    return Response.json({ error: "invalid_request" }, { status: inspection.status, headers: jsonHeaders() });
  }
  const decision = inspection.query.get("decision") ?? "allow";
  if (decision === "deny") {
    return redirectError(inspection.redirectUri, inspection.origin, "access_denied", inspection.query.get("state") ?? "");
  }
  const email = inspection.query.get("email") ?? "";
  const attemptKey = loginAttemptKey(clientIp(request), email);
  if (loginGate) {
    const slot = await loginGate.consume(attemptKey, new Date());
    if (!slot.ok) {
      return Response.json(
        { error: "too_many_attempts" },
        { status: 429, headers: jsonHeaders({ "retry-after": String(slot.retryAfterS) }) },
      );
    }
  }
  const allowed = await verifyIdentity(email, inspection.query.get("password") ?? "");
  if (!allowed) {
    return Response.json({ error: "access_denied" }, { status: 401, headers: jsonHeaders() });
  }
  if (loginGate) await loginGate.success(attemptKey);
  const scopes = scopesAfterOauthConsent(
    inspection.scopes,
    oauthExecuteConsentGranted(inspection.query.get(OAUTH_EXECUTE_CONSENT_FIELD)),
  );
  const code = await signOauthCode(config.secret, inspection.origin, {
    clientId: inspection.query.get("client_id") ?? "",
    redirectUri: inspection.redirectUri,
    challenge: inspection.query.get("code_challenge") ?? "",
    scopes,
    resource: mcpResourceUrl(inspection.origin),
    uid: config.uid,
  });
  const target = authorizationCallbackUrl(inspection.redirectUri, {
    code,
    state: inspection.query.get("state") ?? "",
    iss: inspection.origin,
  });
  return authorizationSuccessResponse(request, target);
}

async function clientAllowed(
  secret: string,
  origin: string,
  params: URLSearchParams,
): Promise<ResolvedClient | null> {
  const client = await resolveClient(secret, origin, params.get("client_id") ?? "");
  if (!client) return null;
  if (client.authMethod === "client_secret_post") {
    const presented = params.get("client_secret") ?? "";
    if (!client.secretHash || !safeEqual(sha256Base64Url(presented), client.secretHash)) return null;
  }
  return client;
}

const invalidGrant = () => Response.json({ error: "invalid_grant" }, { status: 400, headers: jsonHeaders() });

export async function issueToken(request: Request, grants: GrantStore): Promise<Response> {
  const config = oauthReady();
  if (config instanceof Response) return config;
  const origin = mcpPublicOrigin(request);
  const params = await fields(request);
  const client = await clientAllowed(config.secret, origin, params);
  if (!client) return Response.json({ error: "invalid_client" }, { status: 401, headers: jsonHeaders() });
  const resourceParam = params.get("resource");
  const resource = resourceParam ? canonicalResource(resourceParam, origin) : mcpResourceUrl(origin);
  if (!resource) return Response.json({ error: "invalid_target" }, { status: 400, headers: jsonHeaders() });
  const grantType = params.get("grant_type");
  if (grantType === "authorization_code") {
    const code = readOauthCode(config.secret, origin, params.get("code") ?? "", resource);
    if (!code || code.clientId !== params.get("client_id") || code.redirectUri !== (params.get("redirect_uri") ?? "")) {
      return invalidGrant();
    }
    const pkceOk = pkceMatches(params.get("code_verifier") ?? "", code.challenge);
    const outcome = await grants.consumeCode({
      id: grantIdFor("c", code.jti),
      seed: {
        ownerUid: config.uid,
        clientId: code.clientId,
        clientName: client.name,
        redirectHost: hostOf(code.redirectUri),
        scopes: code.scopes,
      },
      now: new Date(),
      reject: !pkceOk,
    });
    if (!pkceOk || !outcome.ok) return invalidGrant();
    return tokenResponse(config.secret, origin, code.uid, code.scopes, resource, code.clientId, outcome);
  }
  if (grantType === "refresh_token") {
    const refresh = readRefreshToken(config.secret, origin, params.get("refresh_token") ?? "", resource, config.uid);
    if (!refresh || refresh.clientId !== params.get("client_id")) return invalidGrant();
    const outcome = await grants.refresh({
      id: refresh.grantId,
      presented: refresh.rotation,
      clientId: refresh.clientId,
      now: new Date(),
    });
    return tokenResponse(config.secret, origin, refresh.uid, refresh.scopes, resource, refresh.clientId, outcome);
  }
  return Response.json({ error: "unsupported_grant_type" }, { status: 400, headers: jsonHeaders() });
}

async function tokenResponse(
  secret: string,
  issuer: string,
  uid: string,
  scopes: McpScope[],
  resource: string,
  clientId: string,
  outcome: GrantOutcome,
): Promise<Response> {
  if (!outcome.ok) return invalidGrant();
  const access = await signAccessToken(secret, issuer, {
    uid,
    scopes,
    resource,
    grantId: outcome.grant.id,
    clientId,
  });
  const refresh = await signRefreshToken(secret, issuer, {
    uid,
    scopes,
    resource,
    clientId,
    grantId: outcome.grant.id,
    rotation: outcome.rotation,
  });
  return Response.json(
    {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope: scopes.join(" "),
    },
    { headers: jsonHeaders() },
  );
}

export async function revokeToken(request: Request, grants: GrantStore): Promise<Response> {
  const config = oauthReady();
  if (config instanceof Response) return new Response(null, { status: 200, headers: jsonHeaders() });
  const origin = mcpPublicOrigin(request);
  const params = await fields(request);
  const resource = mcpResourceUrl(origin);
  const presented = params.get("token") ?? "";
  const refresh = readRefreshToken(config.secret, origin, presented, resource, config.uid);
  const access = readAccessToken(config.secret, origin, presented, resource, config.uid);
  const grantId = refresh?.grantId ?? access?.grantId;
  if (grantId) await grants.revoke(grantId, new Date());
  return new Response(null, { status: 200, headers: jsonHeaders() });
}
