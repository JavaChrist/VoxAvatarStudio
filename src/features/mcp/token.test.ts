import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mcpAndRestSecretsConflict, mcpRevokedFlag, tokensMatch } from "./token.ts";

const secretA = "a".repeat(32);
const secretB = "b".repeat(32);

describe("jetons MCP", () => {
  it("compare en temps constant sur empreinte", () => {
    assert.equal(tokensMatch(secretA, secretA), true);
    assert.equal(tokensMatch(secretA, secretB), false);
    assert.equal(tokensMatch("short", secretA), false);
  });

  it("détecte un secret partagé REST / MCP", () => {
    assert.equal(mcpAndRestSecretsConflict(secretA, secretA), true);
    assert.equal(mcpAndRestSecretsConflict(secretA, secretB), false);
  });

  it("lit le drapeau de révocation", () => {
    assert.equal(mcpRevokedFlag("1"), true);
    assert.equal(mcpRevokedFlag("true"), true);
    assert.equal(mcpRevokedFlag(""), false);
  });
});
