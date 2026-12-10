import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyStaticMcpAuth, decideStaticMcpAuth } from "./static-auth.ts";

const distinct = {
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
  it("accepte WRITE distinct du REST (trois secrets distincts)", () => {
    const decided = decideStaticMcpAuth(distinct);
    assert.equal(decided.outcome, "ok");
    if (decided.outcome === "ok") assert.equal(decided.grant, "write");
  });

  it("accepte TOKEN distinct du REST en lecture", () => {
    const decided = decideStaticMcpAuth({
      ...distinct,
      matchesPrimary: true,
      matchesWrite: false,
    });
    assert.equal(decided.outcome, "ok");
    if (decided.outcome === "ok") assert.equal(decided.grant, "read");
  });

  it("accepte WRITE si TOKEN est identique au REST", () => {
    const decided = decideStaticMcpAuth({
      ...distinct,
      restConflictsPrimary: true,
    });
    assert.equal(decided.outcome, "ok");
    if (decided.outcome === "ok") {
      assert.equal(decided.grant, "write");
      assert.deepEqual(decided.conflictEnv, ["VOX_MCP_TOKEN"]);
    }
  });

  it("refuse TOKEN si TOKEN est identique au REST", () => {
    assert.equal(
      classifyStaticMcpAuth({
        ...distinct,
        matchesPrimary: true,
        matchesWrite: false,
        restConflictsPrimary: true,
      }),
      "secrets_conflict",
    );
  });

  it("accepte TOKEN si WRITE est identique au REST", () => {
    const decided = decideStaticMcpAuth({
      ...distinct,
      matchesPrimary: true,
      matchesWrite: false,
      restConflictsWrite: true,
    });
    assert.equal(decided.outcome, "ok");
    if (decided.outcome === "ok") {
      assert.equal(decided.grant, "read");
      assert.deepEqual(decided.conflictEnv, ["VOX_MCP_WRITE_TOKEN"]);
    }
  });

  it("refuse WRITE si WRITE est identique au REST", () => {
    assert.equal(
      classifyStaticMcpAuth({ ...distinct, restConflictsWrite: true }),
      "secrets_conflict",
    );
  });

  it("refuse TOKEN et WRITE s'ils sont tous deux identiques au REST", () => {
    assert.equal(
      classifyStaticMcpAuth({
        ...distinct,
        matchesPrimary: true,
        matchesWrite: true,
        restConflictsPrimary: true,
        restConflictsWrite: true,
      }),
      "secrets_conflict",
    );
    assert.equal(
      classifyStaticMcpAuth({
        ...distinct,
        restConflictsPrimary: true,
        restConflictsWrite: true,
      }),
      "secrets_conflict",
    );
  });

  it("refuse TOKEN === WRITE (scopes lecture/écriture ambigus)", () => {
    assert.equal(
      classifyStaticMcpAuth({
        ...distinct,
        matchesPrimary: true,
        matchesWrite: true,
      }),
      "ambiguous_scopes",
    );
  });

  it("signale un Bearer qui ne correspond ni à TOKEN ni à WRITE", () => {
    assert.equal(
      classifyStaticMcpAuth({ ...distinct, matchesWrite: false, matchesPrimary: false }),
      "static_token_mismatch",
    );
  });

  it("signale l'absence de TOKEN et WRITE", () => {
    assert.equal(
      classifyStaticMcpAuth({
        ...distinct,
        primaryConfigured: false,
        writeConfigured: false,
        matchesWrite: false,
      }),
      "missing_environment_variable",
    );
  });

  it("signale la révocation d'un WRITE sinon valide", () => {
    assert.equal(classifyStaticMcpAuth({ ...distinct, revoked: true }), "revoked_token");
  });

  it("signale un assistantId hors motif (OAuth continuerait)", () => {
    assert.equal(classifyStaticMcpAuth({ ...distinct, assistantId: "grok.cursor" }), "invalid_assistant_id");
    assert.equal(classifyStaticMcpAuth({ ...distinct, assistantId: "" }), "ok");
  });

  it("signale un uid manquant", () => {
    assert.equal(classifyStaticMcpAuth({ ...distinct, uidConfigured: false }), "missing_environment_variable");
  });
});
