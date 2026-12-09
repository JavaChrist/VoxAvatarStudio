import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchClientDocument, resolveClient } from "./clients.ts";
import { trustedHttps } from "./redirect.ts";

const SECRET = "exemple-oauth-secret-32-caracteres";
const ISSUER = "https://vox.test";

describe("CIMD", () => {
  it("refuse un client_id hors chatgpt.com / claude.ai", async () => {
    assert.equal(trustedHttps(new URL("https://exemple.test/client.json")), false);
    assert.equal(await fetchClientDocument("https://exemple.test/client.json"), null);
    assert.equal(await fetchClientDocument("http://chatgpt.com/client.json"), null);
    assert.equal(await resolveClient(SECRET, ISSUER, "https://chatgpt.com.exemple.test/x"), null);
  });

  it("n'accepte que le document dont client_id et redirections sont de confiance", async () => {
    const clientId = "https://chatgpt.com/oauth/client.json";
    const previous = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), clientId);
      return new Response(
        JSON.stringify({
          client_id: clientId,
          redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect", "https://evil.test/cb"],
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const client = await resolveClient(SECRET, ISSUER, clientId);
      assert.ok(client);
      assert.deepEqual(client?.redirectUris, ["https://chatgpt.com/connector_platform_oauth_redirect"]);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it("refuse un document dont toutes les redirections sont illicites", async () => {
    const clientId = "https://chatgpt.com/oauth/client.json";
    const previous = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ client_id: clientId, redirect_uris: ["https://evil.test/cb"] }), {
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    try {
      assert.equal(await resolveClient(SECRET, ISSUER, clientId), null);
    } finally {
      globalThis.fetch = previous;
    }
  });
});
