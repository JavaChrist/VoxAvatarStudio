import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mcpOriginAllowed, parseAllowedOrigins } from "./origin.ts";

describe("origine MCP", () => {
  it("autorise l'absence d'origine (client natif)", () => {
    assert.equal(mcpOriginAllowed(null, ["https://app.example"], "https://mcp.example"), true);
  });

  it("autorise l'origine du serveur lui-même", () => {
    assert.equal(mcpOriginAllowed("https://mcp.example", [], "https://mcp.example"), true);
  });

  it("refuse une origine navigateur inconnue", () => {
    assert.equal(mcpOriginAllowed("https://evil.test", ["https://app.example"], "https://mcp.example"), false);
  });

  it("parse la liste d'origines", () => {
    assert.deepEqual(parseAllowedOrigins("https://a.test, https://b.test", ["https://c.test"]), [
      "https://a.test",
      "https://b.test",
      "https://c.test",
    ]);
  });
});
