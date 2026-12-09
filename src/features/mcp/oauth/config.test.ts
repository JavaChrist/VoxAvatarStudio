import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { canonicalPublicOrigin, canonicalResource, mcpPublicOrigin, mcpResourceUrl } from "./config.ts";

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
