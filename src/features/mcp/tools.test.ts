import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "./tools.ts";

describe("catalogue MCP", () => {
  it("expose les outils de lecture 01B.1 et le budget 01D.1", () => {
    assert.equal(MCP_READ_TOOLS.length, 14);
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
      "get_project_budget",
      "get_project_expenses",
      "estimate_operation_cost",
      "estimate_project_cost",
      "inspect_media",
    ]);
  });

  it("expose les outils d'écriture 01B.2 sans execute ni suppression", () => {
    assert.deepEqual([...MCP_WRITE_TOOLS], [
      "create_project",
      "update_project",
      "create_folder",
      "update_folder",
      "archive_project",
      "update_script",
      "update_appearance",
      "update_timeline",
      "add_clip",
      "update_clip",
      "move_clip",
      "remove_clip",
      "request_project_budget",
      "request_budget_increase",
      "import_media_from_url",
    ]);
    for (const name of MCP_WRITE_TOOLS) {
      assert.equal((MCP_READ_TOOLS as readonly string[]).includes(name), false);
    }
    assert.equal((MCP_WRITE_TOOLS as readonly string[]).includes("delete_project"), false);
    assert.equal((MCP_WRITE_TOOLS as readonly string[]).includes("delete_folder"), false);
  });

  it("compte 29 outils hors execute", () => {
    assert.equal(MCP_READ_TOOLS.length + MCP_WRITE_TOOLS.length, 29);
  });

  it("n'offre aucun outil d'auto-autorisation budgétaire", () => {
    for (const name of [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS]) {
      assert.equal(/grant|authorize|suspend_budget|approve/.test(name), false);
    }
  });

  it("tient execute hors du lot", () => {
    for (const name of MCP_EXECUTE_TOOLS) {
      assert.equal((MCP_READ_TOOLS as readonly string[]).includes(name), false);
      assert.equal((MCP_WRITE_TOOLS as readonly string[]).includes(name), false);
    }
  });
});
