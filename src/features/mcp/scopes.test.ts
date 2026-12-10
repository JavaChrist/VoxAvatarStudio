import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasMcpExecute,
  hasMcpWrite,
  mcpExecuteRegistrationAllowed,
  parseMcpScopes,
  READ_ONLY_SCOPES,
  READ_WRITE_EXECUTE_SCOPES,
  READ_WRITE_SCOPES,
  scopesForStaticGrant,
} from "./scopes.ts";
import { oauthExecuteConsentGranted, parseRequestedOAuthScopes, scopesAfterOauthConsent } from "./oauth/tokens.ts";
import { MCP_SCOPE } from "./tools.ts";
import { clientOperationId, isVersionConflict } from "./concurrency.ts";

describe("scopes MCP", () => {
  it("reste en lecture seule par défaut", () => {
    assert.deepEqual(parseMcpScopes(undefined), READ_ONLY_SCOPES);
    assert.deepEqual(parseMcpScopes(""), READ_ONLY_SCOPES);
    assert.deepEqual(parseMcpScopes("mcp.read"), READ_ONLY_SCOPES);
  });

  it("n'ajoute write que si demandé explicitement", () => {
    assert.deepEqual(parseMcpScopes("mcp.read,mcp.write"), READ_WRITE_SCOPES);
    assert.deepEqual(parseMcpScopes("mcp.write"), READ_WRITE_SCOPES);
  });

  it("applique mcp.execute sans l'attribuer au jeton lecture ni aux grants OAuth figés", () => {
    assert.equal(mcpExecuteRegistrationAllowed(), true);
    assert.equal(parseMcpScopes("mcp.read,mcp.write,mcp.execute").includes(MCP_SCOPE.execute), true);
    assert.deepEqual(parseMcpScopes("mcp.execute"), [MCP_SCOPE.read, MCP_SCOPE.execute]);
    assert.equal(hasMcpExecute(parseMcpScopes("mcp.read,mcp.write,mcp.execute")), true);
    assert.equal(hasMcpExecute(READ_WRITE_SCOPES), false);
    assert.equal(hasMcpExecute(), false);
    assert.deepEqual(parseRequestedOAuthScopes("mcp.read mcp.write mcp.execute"), READ_WRITE_EXECUTE_SCOPES);
    assert.deepEqual(parseRequestedOAuthScopes("mcp.read mcp.write"), READ_WRITE_SCOPES);
    assert.deepEqual(parseRequestedOAuthScopes(null), READ_WRITE_SCOPES);
    assert.equal(scopesForStaticGrant("read", "mcp.read,mcp.write,mcp.execute").includes(MCP_SCOPE.execute), false);
    assert.deepEqual(scopesForStaticGrant("write", "mcp.execute"), READ_WRITE_EXECUTE_SCOPES);
    assert.deepEqual(scopesForStaticGrant("write", undefined), READ_WRITE_SCOPES);
    assert.equal(oauthExecuteConsentGranted("1"), true);
    assert.equal(oauthExecuteConsentGranted("on"), false);
    assert.equal(oauthExecuteConsentGranted("mcp.execute"), false);
    assert.deepEqual(scopesAfterOauthConsent(READ_WRITE_SCOPES, false), READ_WRITE_SCOPES);
    assert.deepEqual(scopesAfterOauthConsent(READ_WRITE_EXECUTE_SCOPES, false), READ_WRITE_SCOPES);
    assert.deepEqual(scopesAfterOauthConsent(READ_WRITE_SCOPES, true), READ_WRITE_EXECUTE_SCOPES);
    assert.deepEqual(scopesAfterOauthConsent(parseRequestedOAuthScopes(null) ?? [], true), READ_WRITE_EXECUTE_SCOPES);
  });

  it("refuse write tant que le scope n'est pas explicite", () => {
    assert.equal(hasMcpWrite(READ_ONLY_SCOPES), false);
    assert.equal(hasMcpWrite(parseMcpScopes(undefined)), false);
    assert.equal(hasMcpWrite(READ_WRITE_SCOPES), true);
  });
});

describe("concurrence et idempotence", () => {
  it("détecte un updatedAt différent", () => {
    assert.equal(isVersionConflict("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"), false);
    assert.equal(isVersionConflict("2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"), true);
  });

  it("accepte une clé d'opération lisible", () => {
    assert.equal(clientOperationId("recette-01b2-a1"), "recette-01b2-a1");
    assert.equal(clientOperationId("short"), null);
    assert.equal(clientOperationId("***"), null);
  });
});
