import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mcpSafeMeta } from "./redact.ts";

describe("journal MCP", () => {
  it("masque jetons, URLs et clés sensibles", () => {
    const safe = mcpSafeMeta({
      assistantId: "grok-cursor",
      uid: "abc",
      tool: "create_project",
      authorization: "Bearer super-secret",
      url: "https://storage.googleapis.com/bucket/file?X-Goog-Signature=abc",
      note: "ok",
    });
    assert.deepEqual(safe, {
      assistantId: "grok-cursor",
      uid: "abc",
      tool: "create_project",
      authorization: "[redacted]",
      url: "[redacted]",
      note: "ok",
    });
    assert.equal(mcpSafeMeta("Bearer abcdefghijklmnop"), "[redacted]");
  });
});
