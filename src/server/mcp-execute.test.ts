import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS } from "../features/mcp/tools.ts";
import { hasMcpExecute, mcpExecuteRegistrationAllowed } from "../features/mcp/scopes.ts";
import { MCP_SCOPE } from "../features/mcp/tools.ts";
import { MCP_EXECUTE_PREPARED_NAMES } from "../features/mcp/execute-catalog.ts";

const server = readFileSync(new URL("./mcp-server.ts", import.meta.url), "utf8");
const execute = readFileSync(new URL("./mcp-execute.ts", import.meta.url), "utf8");
const scopes = readFileSync(new URL("../features/mcp/scopes.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");

describe("mcp-execute actif", () => {
  it("s'enregistre sur le handler execute seulement", () => {
    assert.match(server, /mcp-execute/);
    assert.match(server, /mcpExecuteHandler/);
    assert.match(execute, /mcpExecuteRegistrationAllowed/);
    assert.match(scopes, /export function mcpExecuteRegistrationAllowed\(\): boolean \{\s*return true;/s);
    assert.equal(mcpExecuteRegistrationAllowed(), true);
    assert.equal(hasMcpExecute([MCP_SCOPE.read, MCP_SCOPE.write, MCP_SCOPE.execute]), true);
    assert.equal(hasMcpExecute([MCP_SCOPE.read, MCP_SCOPE.write]), false);
    assert.equal(hasMcpExecute(), false);
    assert.match(route, /hasMcpExecute\(auth\.identity\.scopes\)/);
    assert.match(route, /mcpExecuteHandler/);
  });

  it("accepte 16:9 sur start_export, pas sur generate_avatar_video", () => {
    const start = server.slice(server.indexOf('"start_export"'), server.indexOf('"start_export"') + 1200);
    assert.match(start, /16:9/);
    const avatar = server.slice(server.indexOf('"generate_avatar_video"'), server.indexOf('"generate_inserts"'));
    assert.doesNotMatch(avatar, /16:9/);
    assert.match(execute, /isCompositionFormat/);
    assert.match(execute, /startMontageRender/);
    assert.doesNotMatch(execute, /montage_blocked/);
  });

  it("enregistre les 6 outils préparés, pas cancel_job", () => {
    assert.equal(MCP_EXECUTE_TOOLS.includes("cancel_job"), true);
    for (const name of MCP_EXECUTE_PREPARED_NAMES) {
      assert.match(server, new RegExp(`"${name}"`));
    }
    assert.doesNotMatch(server, /"cancel_job"/);
    assert.match(execute, /get_generation_status/);
    assert.match(execute, /execute_disabled/);
  });

  it("réutilise runStudioPaid sans importer les SDK fournisseurs", () => {
    assert.match(execute, /runStudioPaid/);
    assert.match(execute, /generateScript/);
    assert.match(execute, /generateVoice/);
    assert.match(execute, /startRender/);
    assert.doesNotMatch(execute, /@fal-ai|@anthropic-ai|elevenlabs|queue\.submit/);
  });
});
