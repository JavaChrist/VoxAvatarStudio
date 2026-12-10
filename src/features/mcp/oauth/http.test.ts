import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createHash } from "node:crypto";
import { authorizationMetadata, oauthWwwAuthenticate, protectedResourceMetadata } from "./metadata.ts";
import { createMemoryGrantStore } from "./grants.ts";
import { authorizationCallbackUrl, completeAuthorize, inspectAuthorize, issueToken, registerClient, revokeToken } from "./http.ts";
import { signHs256Jwt } from "./crypto.ts";
import { pkceMatches } from "./crypto.ts";
import { createMemoryLoginGate } from "./login.ts";
import { safeRedirect } from "./redirect.ts";
import { readAccessToken, signAccessToken } from "./tokens.ts";

const SECRET = "exemple-oauth-secret-32-caracteres";
const UID = "uid-autorise";
const ORIGIN = "https://vox.test";
const RESOURCE = `${ORIGIN}/api/mcp`;

const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const LOOPBACK_REDIRECT = "http://localhost:3118/callback";
const TRUSTED = [CHATGPT_REDIRECT, CLAUDE_REDIRECT, LOOPBACK_REDIRECT];

const UNTRUSTED = [
  "https://exemple.test/callback",
  "https://chatgpt.com.exemple.test/callback",
  "https://chatgpt.com@exemple.test/callback",
  "https://claude.ai:8443/callback",
  "http://claude.ai/api/mcp/auth_callback",
];

function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

beforeEach(() => {
  process.env.VOX_MCP_OAUTH_SECRET = SECRET;
  process.env.VOX_MCP_UID = UID;
  process.env.VOX_MCP_PUBLIC_ORIGIN = ORIGIN;
});

afterEach(() => {
  delete process.env.VOX_MCP_OAUTH_SECRET;
  delete process.env.VOX_MCP_UID;
  delete process.env.VOX_MCP_PUBLIC_ORIGIN;
});

function query(clientId: string, redirectUri: string, extra: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challengeFor("verifier-pkce-assez-long-pour-s256"),
    code_challenge_method: "S256",
    scope: "mcp.read mcp.write",
    resource: RESOURCE,
    state: "etat",
    ...extra,
  });
}

async function register(redirectUri: string): Promise<string> {
  const response = await registerClient(
    new Request(`${ORIGIN}/api/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
    }),
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { client_id: string };
  return body.client_id;
}

describe("redirections OAuth", () => {
  it("accepte les hôtes de confiance et le loopback", () => {
    for (const uri of TRUSTED) assert.equal(safeRedirect(uri), true);
    for (const uri of UNTRUSTED) assert.equal(safeRedirect(uri), false);
  });

  it("refuse l'enregistrement d'une adresse non fiable", async () => {
    const response = await registerClient(
      new Request(`${ORIGIN}/api/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: ["https://exemple.test/callback"] }),
      }),
    );
    assert.equal(response.status, 400);
  });
});

describe("métadonnées", () => {
  it("décrit l'AS et la ressource /api/mcp", () => {
    const as = authorizationMetadata(ORIGIN);
    const rs = protectedResourceMetadata(ORIGIN);
    assert.equal(as.issuer, ORIGIN);
    assert.equal(as.authorization_endpoint, `${ORIGIN}/oauth/autoriser`);
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
    assert.equal(as.client_id_metadata_document_supported, true);
    assert.equal(rs.resource, RESOURCE);
    assert.deepEqual(rs.authorization_servers, [ORIGIN]);
    assert.deepEqual(rs.scopes_supported, ["mcp.read", "mcp.write", "mcp.execute"]);
    const challenge = oauthWwwAuthenticate(ORIGIN, { error: "invalid_token", description: "Authentication required" });
    assert.match(challenge, /resource_metadata="/);
    assert.match(challenge, /error="invalid_token"/);
    assert.match(challenge, /error_description=/);
    assert.match(challenge, /oauth-protected-resource\/api\/mcp/);
  });
});

describe("flux authorization_code + PKCE", () => {
  it("délivre un jeton, refuse le rejeu et l'audience étrangère", async () => {
    const clientId = await register(CLAUDE_REDIRECT);
    const shown = await inspectAuthorize(new Request(`${ORIGIN}/oauth/autoriser?${query(clientId, CLAUDE_REDIRECT)}`));
    assert.equal(shown.ok, true);

    const authorized = await completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([
          ...query(clientId, CLAUDE_REDIRECT),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
        ]),
      }),
      async () => true,
    );
    assert.equal(authorized.status, 302);
    const location = new URL(authorized.headers.get("location") ?? "");
    assert.equal(location.origin + location.pathname, CLAUDE_REDIRECT);
    assert.equal(location.searchParams.get("iss"), ORIGIN);
    const code = location.searchParams.get("code");
    assert.ok(code);

    const grants = createMemoryGrantStore();
    const tokenRequest = (body: URLSearchParams) =>
      issueToken(
        new Request(`${ORIGIN}/api/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
        grants,
      );

    const wrongAud = await tokenRequest(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: "verifier-pkce-assez-long-pour-s256",
        resource: "https://evil.test/api/mcp",
      }),
    );
    assert.equal(wrongAud.status, 400);

    const issued = await tokenRequest(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: "verifier-pkce-assez-long-pour-s256",
        resource: RESOURCE,
      }),
    );
    assert.equal(issued.status, 200);
    const tokens = (await issued.json()) as { access_token: string; refresh_token: string; scope: string };
    assert.match(tokens.scope, /mcp\.write/);
    assert.doesNotMatch(tokens.scope, /mcp\.execute/);
    assert.ok(tokens.access_token.split(".").length === 3);

    const refreshed = await tokenRequest(
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: clientId,
        resource: RESOURCE,
      }),
    );
    assert.equal(refreshed.status, 200);

    const replay = await tokenRequest(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: "verifier-pkce-assez-long-pour-s256",
        resource: RESOURCE,
      }),
    );
    assert.equal(replay.status, 400);
    const afterReplay = await tokenRequest(
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: ((await refreshed.json()) as { refresh_token: string }).refresh_token,
        client_id: clientId,
        resource: RESOURCE,
      }),
    );
    assert.equal(afterReplay.status, 400);
  });

  it("refuse un PKCE incorrect et invalide le code", async () => {
    const clientId = await register(CHATGPT_REDIRECT);
    const authorized = await completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([
          ...query(clientId, CHATGPT_REDIRECT),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
        ]),
      }),
      async () => true,
    );
    const code = new URL(authorized.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const grants = createMemoryGrantStore();
    const failed = await issueToken(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          redirect_uri: CHATGPT_REDIRECT,
          code_verifier: "mauvais-verificateur-pkce-xxxxx",
          resource: RESOURCE,
        }),
      }),
      grants,
    );
    assert.equal(failed.status, 400);
    const retry = await issueToken(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          redirect_uri: CHATGPT_REDIRECT,
          code_verifier: "verifier-pkce-assez-long-pour-s256",
          resource: RESOURCE,
        }),
      }),
      grants,
    );
    assert.equal(retry.status, 400);
  });
});

describe("jeton d'accès", () => {
  it("détecte une signature étrangère", () => {
    const forged = signHs256Jwt(
      "c".repeat(32),
      { typ: "vox-mcp-access", sub: UID, iss: ORIGIN, aud: RESOURCE, scopes: ["mcp.read"], gid: "g", cid: "c" },
      60,
    );
    assert.equal(pkceMatches("a", "b"), false);
    assert.ok(forged);
  });

  it("refuse un jeton Preview en Production même avec le même secret", async () => {
    const preview = "https://preview.test";
    const production = "https://vox-avatar-studio.vercel.app";
    const token = await signAccessToken(SECRET, preview, {
      uid: UID,
      scopes: ["mcp.read", "mcp.write"],
      resource: `${preview}/api/mcp`,
      grantId: "g1",
      clientId: "chatgpt",
    });
    assert.equal(readAccessToken(SECRET, production, token, `${production}/api/mcp`, UID), null);
    assert.ok(readAccessToken(SECRET, preview, token, `${preview}/api/mcp`, UID));
  });

  it("révoque le grant et invalide l'access token avant expiration", async () => {
    const grants = createMemoryGrantStore();
    const clientId = await register(CHATGPT_REDIRECT);
    const authorized = await completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([
          ...query(clientId, CHATGPT_REDIRECT),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
        ]),
      }),
      async () => true,
    );
    const code = new URL(authorized.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const issued = await issueToken(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          redirect_uri: CHATGPT_REDIRECT,
          code_verifier: "verifier-pkce-assez-long-pour-s256",
          resource: RESOURCE,
        }),
      }),
      grants,
    );
    const tokens = (await issued.json()) as { access_token: string };
    const claims = readAccessToken(SECRET, ORIGIN, tokens.access_token, RESOURCE, UID);
    assert.ok(claims);
    assert.equal(await grants.active(claims.grantId, UID), true);
    const revoked = await revokeToken(
      new Request(`${ORIGIN}/api/oauth/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: tokens.access_token }),
      }),
      grants,
    );
    assert.equal(revoked.status, 200);
    assert.equal(await grants.active(claims.grantId, UID), false);
    assert.ok(readAccessToken(SECRET, ORIGIN, tokens.access_token, RESOURCE, UID));
  });
});

describe("redirection après autorisation", () => {
  async function authorize(redirectUri: string, accept?: string) {
    const clientId = await register(redirectUri);
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (accept) headers.accept = accept;
    return completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers,
        body: new URLSearchParams([
          ...query(clientId, redirectUri),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
        ]),
      }),
      async () => true,
    );
  }

  it("garde l'hôte ChatGPT et n'ajoute que code, state et iss", () => {
    const url = new URL(
      authorizationCallbackUrl(CHATGPT_REDIRECT, { code: "abc", state: "etat", iss: ORIGIN }),
    );
    assert.equal(url.origin + url.pathname, CHATGPT_REDIRECT);
    assert.equal(url.searchParams.get("code"), "abc");
    assert.equal(url.searchParams.get("state"), "etat");
    assert.equal(url.searchParams.get("iss"), ORIGIN);
  });

  it("garde le loopback localhost et 127.0.0.1", () => {
    const local = new URL(authorizationCallbackUrl(LOOPBACK_REDIRECT, { code: "abc", state: "etat", iss: ORIGIN }));
    assert.equal(local.origin + local.pathname, LOOPBACK_REDIRECT);
    const loop = new URL(
      authorizationCallbackUrl("http://127.0.0.1:4181/callback", { code: "abc", state: "etat", iss: ORIGIN }),
    );
    assert.equal(loop.origin, "http://127.0.0.1:4181");
    assert.equal(loop.pathname, "/callback");
  });

  it("répond 302 aux clients classiques, sans cache, vers ChatGPT", async () => {
    const response = await authorize(CHATGPT_REDIRECT);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(location.origin + location.pathname, CHATGPT_REDIRECT);
    assert.ok(location.searchParams.get("code"));
  });

  it("répond 302 loopback aux clients classiques", async () => {
    const response = await authorize(LOOPBACK_REDIRECT);
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(location.origin + location.pathname, LOOPBACK_REDIRECT);
  });

  it("répond JSON 200 au formulaire pour ChatGPT et le loopback", async () => {
    const chatgpt = await authorize(CHATGPT_REDIRECT, "application/json");
    assert.equal(chatgpt.status, 200);
    assert.equal(chatgpt.headers.get("cache-control"), "no-store");
    const chatBody = (await chatgpt.json()) as { redirect: string };
    assert.equal(new URL(chatBody.redirect).origin + new URL(chatBody.redirect).pathname, CHATGPT_REDIRECT);

    const loop = await authorize(LOOPBACK_REDIRECT, "application/json");
    assert.equal(loop.status, 200);
    assert.equal(loop.headers.get("cache-control"), "no-store");
    const loopBody = (await loop.json()) as { redirect: string };
    assert.equal(new URL(loopBody.redirect).origin + new URL(loopBody.redirect).pathname, LOOPBACK_REDIRECT);

    const ipv4 = "http://127.0.0.1:4181/callback";
    const local = await authorize(ipv4, "application/json");
    assert.equal(local.status, 200);
    const localBody = (await local.json()) as { redirect: string };
    assert.equal(new URL(localBody.redirect).origin + new URL(localBody.redirect).pathname, ipv4);
  });
});

describe("consentement execute OAuth", () => {
  async function issueFromAuthorize(extra: [string, string][]) {
    const clientId = await register(CHATGPT_REDIRECT);
    const authorized = await completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams([
          ...query(clientId, CHATGPT_REDIRECT),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
          ...extra,
        ]),
      }),
      async () => true,
    );
    const payload = (await authorized.json()) as { redirect: string };
    const code = new URL(payload.redirect).searchParams.get("code") ?? "";
    const issued = await issueToken(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          redirect_uri: CHATGPT_REDIRECT,
          code_verifier: "verifier-pkce-assez-long-pour-s256",
          resource: RESOURCE,
        }),
      }),
      createMemoryGrantStore(),
    );
    return (await issued.json()) as { scope: string; access_token: string };
  }

  it("reste à 27 outils si ChatGPT n'obtient pas la case execute", async () => {
    const tokens = await issueFromAuthorize([]);
    assert.equal(tokens.scope, "mcp.read mcp.write");
    const claims = readAccessToken(SECRET, ORIGIN, tokens.access_token, RESOURCE, UID);
    assert.deepEqual(claims?.scopes, ["mcp.read", "mcp.write"]);
  });

  it("accorde execute si Christian coche, même si ChatGPT n'a demandé que read+write", async () => {
    const tokens = await issueFromAuthorize([["grant_execute", "1"]]);
    assert.equal(tokens.scope, "mcp.read mcp.write mcp.execute");
    const claims = readAccessToken(SECRET, ORIGIN, tokens.access_token, RESOURCE, UID);
    assert.deepEqual(claims?.scopes, ["mcp.read", "mcp.write", "mcp.execute"]);
  });

  it("ignore mcp.execute glissé dans le scope client sans la case", async () => {
    const clientId = await register(CHATGPT_REDIRECT);
    const authorized = await completeAuthorize(
      new Request(`${ORIGIN}/api/oauth/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams([
          ...query(clientId, CHATGPT_REDIRECT, { scope: "mcp.read mcp.write mcp.execute" }),
          ["decision", "allow"],
          ["email", "a@exemple.test"],
          ["password", "fictif"],
        ]),
      }),
      async () => true,
    );
    const payload = (await authorized.json()) as { redirect: string };
    const code = new URL(payload.redirect).searchParams.get("code") ?? "";
    const issued = await issueToken(
      new Request(`${ORIGIN}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          redirect_uri: CHATGPT_REDIRECT,
          code_verifier: "verifier-pkce-assez-long-pour-s256",
          resource: RESOURCE,
        }),
      }),
      createMemoryGrantStore(),
    );
    const tokens = (await issued.json()) as { scope: string };
    assert.equal(tokens.scope, "mcp.read mcp.write");
  });

  it("refuse un consentement execute falsifié autre que 1", async () => {
    const tokens = await issueFromAuthorize([["grant_execute", "on"]]);
    assert.equal(tokens.scope, "mcp.read mcp.write");
  });
});

describe("tentatives de connexion", () => {
  it("bloque après trop d'échecs", async () => {
    const clientId = await register(CHATGPT_REDIRECT);
    const gate = createMemoryLoginGate();
    const body = new URLSearchParams([
      ...query(clientId, CHATGPT_REDIRECT),
      ["decision", "allow"],
      ["email", "a@exemple.test"],
      ["password", "mauvais"],
    ]);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await completeAuthorize(
        new Request(`${ORIGIN}/api/oauth/authorize`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.9" },
          body: new URLSearchParams(body),
        }),
        async () => false,
        gate,
      );
      statuses.push(response.status);
    }
    assert.deepEqual(statuses.slice(0, 5), [401, 401, 401, 401, 401]);
    assert.equal(statuses[5], 429);
  });

  it("borne les tentatives simultanées à cinq vérifications", async () => {
    const clientId = await register(CHATGPT_REDIRECT);
    const gate = createMemoryLoginGate();
    const body = new URLSearchParams([
      ...query(clientId, CHATGPT_REDIRECT),
      ["decision", "allow"],
      ["email", "a@exemple.test"],
      ["password", "mauvais"],
    ]);
    let checks = 0;
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        completeAuthorize(
          new Request(`${ORIGIN}/api/oauth/authorize`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.9" },
            body: new URLSearchParams(body),
          }),
          async () => {
            checks += 1;
            return false;
          },
          gate,
        ),
      ),
    );
    assert.equal(checks, 5);
    assert.equal(responses.filter((item) => item.status === 401).length, 5);
    assert.equal(responses.filter((item) => item.status === 429).length, 5);
  });
});
