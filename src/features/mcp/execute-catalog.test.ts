import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MCP_EXECUTE_CATALOG, mcpExecuteToolCountWhenActive, MCP_EXECUTE_PREPARED_NAMES } from "./execute-catalog.ts";
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "./tools.ts";

describe("catalogue execute préparé", () => {
  it("prépare 6 outils, sans cancel_job, permission mcp.execute, sans confirmation budgétaire extra", () => {
    assert.equal(MCP_EXECUTE_CATALOG.length, 6);
    assert.deepEqual([...MCP_EXECUTE_PREPARED_NAMES], [
      "generate_script",
      "adjust_script",
      "generate_voice",
      "generate_avatar_video",
      "generate_inserts",
      "start_export",
    ]);
    assert.equal(MCP_EXECUTE_TOOLS.includes("cancel_job"), true);
    assert.equal(MCP_EXECUTE_PREPARED_NAMES.includes("cancel_job" as never), false);
    for (const tool of MCP_EXECUTE_CATALOG) {
      assert.equal(tool.permission, "mcp.execute");
      assert.equal(tool.extraBudgetConfirm, false);
      assert.ok(tool.rest.startsWith("POST /api/projects/"));
      assert.ok(tool.params.some((param) => param.name === "projectId" && param.required));
    }
    assert.equal(mcpExecuteToolCountWhenActive(), MCP_READ_TOOLS.length + MCP_WRITE_TOOLS.length + 6);
    assert.equal(MCP_READ_TOOLS.length + MCP_WRITE_TOOLS.length, 29);
    assert.equal(mcpExecuteToolCountWhenActive(), 35);
  });
});
