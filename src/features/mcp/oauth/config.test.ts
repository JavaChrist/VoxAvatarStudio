import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { canonicalPublicOrigin, canonicalResource, mcpPublicOrigin, mcpResourceUrl, oauthSecret } from "./config.ts";

describe("origine publique OAuth", () => {
  afterEach(() => {
    delete process.env.VOX_MCP_PUBLIC_ORIGIN;
    delete process.env.VERCEL_URL;
  });

  it("retire query, fragment et slash d'un lien ChatGPT collé", () => {
    const dirty =
      "https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app?utm_source=chatgpt.com/";
    assert.equal(
      canonicalPublicOrigin(dirty),
      "https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app",
    );
  });

  it("sert d'issuer même si VOX_MCP_PUBLIC_ORIGIN contient une query", () => {
    process.env.VOX_MCP_PUBLIC_ORIGIN =
      "https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app?utm_source=chatgpt.com";
    const origin = mcpPublicOrigin(new Request("https://ignored.test/api/mcp"));
    assert.equal(origin, "https://vox-avatar-studio-git-feat-mcp-01c-oauth-javachrist-projects.vercel.app");
    assert.equal(mcpResourceUrl(origin), `${origin}/api/mcp`);
  });

  it("accepte une resource avec query tracking", () => {
    const origin = "https://vox.test";
    assert.equal(
      canonicalResource("https://vox.test/api/mcp?utm_source=chatgpt.com", origin),
      "https://vox.test/api/mcp",
    );
  });
});

describe("secret OAuth vs jetons statiques", () => {
  const previous = {
    oauth: process.env.VOX_MCP_OAUTH_SECRET,
    rest: process.env.VOX_API_TOKEN,
    token: process.env.VOX_MCP_TOKEN,
    write: process.env.VOX_MCP_WRITE_TOKEN,
  };

  afterEach(() => {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore("VOX_MCP_OAUTH_SECRET", previous.oauth);
    restore("VOX_API_TOKEN", previous.rest);
    restore("VOX_MCP_TOKEN", previous.token);
    restore("VOX_MCP_WRITE_TOKEN", previous.write);
  });

  it("reste disponible si TOKEN égale REST et WRITE est distinct", () => {
    process.env.VOX_MCP_OAUTH_SECRET = "o".repeat(32);
    process.env.VOX_API_TOKEN = "r".repeat(32);
    process.env.VOX_MCP_TOKEN = "r".repeat(32);
    process.env.VOX_MCP_WRITE_TOKEN = "w".repeat(32);
    assert.equal(oauthSecret(), "o".repeat(32));
  });

  it("reste disponible si WRITE égale REST et TOKEN est distinct", () => {
    process.env.VOX_MCP_OAUTH_SECRET = "o".repeat(32);
    process.env.VOX_API_TOKEN = "r".repeat(32);
    process.env.VOX_MCP_TOKEN = "t".repeat(32);
    process.env.VOX_MCP_WRITE_TOKEN = "r".repeat(32);
    assert.equal(oauthSecret(), "o".repeat(32));
  });

  it("est refusé s'il est identique au REST", () => {
    process.env.VOX_MCP_OAUTH_SECRET = "r".repeat(32);
    process.env.VOX_API_TOKEN = "r".repeat(32);
    process.env.VOX_MCP_TOKEN = "t".repeat(32);
    process.env.VOX_MCP_WRITE_TOKEN = "w".repeat(32);
    assert.equal(oauthSecret(), null);
  });
});
