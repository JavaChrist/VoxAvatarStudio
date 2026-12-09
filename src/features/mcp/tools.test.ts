import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "./tools.ts";

describe("catalogue 01B.1", () => {
  it("expose exactement neuf outils de lecture", () => {
    assert.equal(MCP_READ_TOOLS.length, 9);
    assert.deepEqual([...MCP_READ_TOOLS], [
      "list_projects",
      "get_project",
      "list_folders",
      "list_media",
      "get_timeline",
      "list_exports",
      "get_generation_status",
      "get_project_capabilities",
      "list_outfits",
    ]);
  });

  it("tient write et execute hors du lot", () => {
    for (const name of [...MCP_WRITE_TOOLS, ...MCP_EXECUTE_TOOLS]) {
      assert.equal((MCP_READ_TOOLS as readonly string[]).includes(name), false);
    }
  });
});
