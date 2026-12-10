import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyStaticMcpAuth } from "./static-auth.ts";

const ok = {
  primaryConfigured: true,
  writeConfigured: true,
  matchesPrimary: false,
  matchesWrite: true,
  restConflictsPrimary: false,
  restConflictsWrite: false,
  revoked: false,
  uidConfigured: true,
  assistantId: "grok-cursor",
};

describe("classification Bearer MCP statique", () => {
  it("accepte un WRITE configuré correspondant", () => {
    assert.equal(classifyStaticMcpAuth(ok), "ok");
  });

  it("signale l'absence de TOKEN et WRITE", () => {
    assert.equal(
      classifyStaticMcpAuth({ ...ok, primaryConfigured: false, writeConfigured: false, matchesWrite: false }),
      "missing_environment_variable",
    );
  });

  it("signale un Bearer qui ne correspond ni à TOKEN ni à WRITE", () => {
    assert.equal(classifyStaticMcpAuth({ ...ok, matchesWrite: false, matchesPrimary: false }), "static_token_mismatch");
  });

  it("signale un conflit REST avant l'identité", () => {
    assert.equal(classifyStaticMcpAuth({ ...ok, restConflictsWrite: true }), "secrets_conflict");
  });

  it("signale la révocation", () => {
    assert.equal(classifyStaticMcpAuth({ ...ok, revoked: true }), "revoked_token");
  });

  it("signale un assistantId hors motif (OAuth continuerait)", () => {
    assert.equal(classifyStaticMcpAuth({ ...ok, assistantId: "grok.cursor" }), "invalid_assistant_id");
    assert.equal(classifyStaticMcpAuth({ ...ok, assistantId: "" }), "ok");
  });

  it("signale un uid manquant", () => {
    assert.equal(classifyStaticMcpAuth({ ...ok, uidConfigured: false }), "missing_environment_variable");
  });
});
