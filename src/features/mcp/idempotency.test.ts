import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MCP_IDEMPOTENCY_PENDING_MS,
  decideMcpIdempotencyAbort,
  decideMcpIdempotencyClaim,
  decideMcpIdempotencyComplete,
  mcpOperationDocId,
  mcpRequestFingerprint,
  type McpIdempotencyRecord,
} from "./idempotency.ts";

const base = {
  ownerUid: "owner-a",
  assistantId: "grok-cursor",
  tool: "create_project",
  clientOperationId: "mcp-01b2-key-1",
  fingerprint: mcpRequestFingerprint({ topic: "A" }),
  status: "pending" as const,
  resource: null,
  result: null,
  updatedAtMs: 1_000,
};

describe("idempotence MCP", () => {
  it("isole propriétaire, assistant et type d'opération", () => {
    const project = mcpOperationDocId("u1", "a1", "create_project", "same-key-xx");
    const folder = mcpOperationDocId("u1", "a1", "create_folder", "same-key-xx");
    const otherOwner = mcpOperationDocId("u2", "a1", "create_project", "same-key-xx");
    const otherAssistant = mcpOperationDocId("u1", "a2", "create_project", "same-key-xx");
    assert.notEqual(project, folder);
    assert.notEqual(project, otherOwner);
    assert.notEqual(project, otherAssistant);
  });

  it("empreinte identique pour un JSON réordonné", () => {
    assert.equal(mcpRequestFingerprint({ b: 1, a: 2 }), mcpRequestFingerprint({ a: 2, b: 1 }));
    assert.notEqual(mcpRequestFingerprint({ topic: "A" }), mcpRequestFingerprint({ topic: "B" }));
  });

  it("sérialise deux claims : un claimed, l'autre in_progress", () => {
    const first = decideMcpIdempotencyClaim(null, {
      uid: "owner-a",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: base.fingerprint,
      nowMs: 1_000,
    });
    assert.equal(first.kind, "claimed");
    const second = decideMcpIdempotencyClaim(base, {
      uid: "owner-a",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: base.fingerprint,
      nowMs: 1_100,
    });
    assert.equal(second.kind, "in_progress");
  });

  it("rejette une même clé avec un contenu différent", () => {
    const decision = decideMcpIdempotencyClaim(base, {
      uid: "owner-a",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: mcpRequestFingerprint({ topic: "B" }),
      nowMs: 1_100,
    });
    assert.equal(decision.kind, "conflict");
  });

  it("rejoue le résultat une fois complété", () => {
    const completed: McpIdempotencyRecord = {
      ...base,
      status: "completed",
      resource: "proj1",
      result: { project: { id: "proj1" } },
    };
    const decision = decideMcpIdempotencyClaim(completed, {
      uid: "owner-a",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: base.fingerprint,
      nowMs: 2_000,
    });
    assert.deepEqual(decision, { kind: "replay", result: completed.result, resource: "proj1" });
  });

  it("interdit la lecture croisée d'un autre propriétaire", () => {
    const decision = decideMcpIdempotencyClaim(base, {
      uid: "owner-b",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: base.fingerprint,
      nowMs: 1_100,
    });
    assert.equal(decision.kind, "forbidden");
  });

  it("reprend un pending périmé sans créer une deuxième empreinte", () => {
    const decision = decideMcpIdempotencyClaim(base, {
      uid: "owner-a",
      assistantId: "grok-cursor",
      tool: "create_project",
      fingerprint: base.fingerprint,
      nowMs: 1_000 + MCP_IDEMPOTENCY_PENDING_MS,
    });
    assert.equal(decision.kind, "claimed");
  });

  it("n'abandonne un pending que pour le même propriétaire et la même empreinte", () => {
    assert.equal(decideMcpIdempotencyAbort(base, { uid: "owner-a", fingerprint: base.fingerprint }), true);
    assert.equal(decideMcpIdempotencyAbort({ ...base, status: "completed" }, { uid: "owner-a", fingerprint: base.fingerprint }), false);
    assert.equal(decideMcpIdempotencyComplete(base, { uid: "owner-a", fingerprint: base.fingerprint }), "write");
    assert.equal(decideMcpIdempotencyComplete({ ...base, status: "completed" }, { uid: "owner-a", fingerprint: base.fingerprint }), "replay");
  });
});
