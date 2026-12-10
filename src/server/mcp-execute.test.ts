import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS } from "../features/mcp/tools.ts";
import { hasMcpExecute } from "../features/mcp/scopes.ts";
import { MCP_SCOPE } from "../features/mcp/tools.ts";

const server = readFileSync(new URL("./mcp-server.ts", import.meta.url), "utf8");
const execute = readFileSync(new URL("./mcp-execute.ts", import.meta.url), "utf8");
const scopes = readFileSync(new URL("../features/mcp/scopes.ts", import.meta.url), "utf8");

describe("mcp-execute préparé, inactif", () => {
  it("ne s'enregistre pas sur le serveur MCP", () => {
    assert.doesNotMatch(server, /mcp-execute/);
    assert.match(execute, /mcpExecuteRegistrationAllowed/);
    assert.match(scopes, /export function mcpExecuteRegistrationAllowed\(\): boolean \{\s*return false;/s);
    assert.equal(hasMcpExecute([MCP_SCOPE.read, MCP_SCOPE.write, MCP_SCOPE.execute]), false);
    assert.equal(hasMcpExecute(), false);
  });

  it("prépare les outils hors annulation", () => {
    assert.equal(MCP_EXECUTE_TOOLS.includes("cancel_job"), true);
    assert.match(execute, /MCP_EXECUTE_PREPARED/);
    assert.match(execute, /Annulation de job/);
    assert.match(execute, /get_generation_status/);
    assert.match(execute, /execute_disabled/);
  });

  it("n'importe aucun fournisseur payant", () => {
    assert.doesNotMatch(execute, /@fal-ai|@anthropic-ai|elevenlabs|generateScript|generateVoice|startRender|queue\.submit|runStudioPaid/);
  });
});
