import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  MCP_CLIP_REMOVE_ANNOTATIONS,
  MCP_EXECUTE_ANNOTATIONS,
  MCP_EXECUTE_SECURITY,
  MCP_READ_ANNOTATIONS,
  MCP_WRITE_ANNOTATIONS,
  MCP_WRITE_IDEMPOTENT_ANNOTATIONS,
} from "./annotations.ts";
import { MCP_EXECUTE_PREPARED_NAMES } from "./execute-catalog.ts";
import { MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "./tools.ts";

const server = readFileSync(new URL("../../server/mcp-server.ts", import.meta.url), "utf8");

describe("annotations MCP", () => {
  it("marque la lecture comme lecture seule", () => {
    assert.equal(MCP_READ_ANNOTATIONS.readOnlyHint, true);
    for (const name of MCP_READ_TOOLS) {
      assert.match(server, new RegExp(`"${name}"[\\s\\S]{0,400}MCP_READ_ANNOTATIONS`));
    }
  });

  it("ne présente jamais l'écriture comme de la lecture", () => {
    assert.equal(MCP_WRITE_ANNOTATIONS.readOnlyHint, false);
    assert.equal(MCP_WRITE_IDEMPOTENT_ANNOTATIONS.readOnlyHint, false);
    assert.equal(MCP_CLIP_REMOVE_ANNOTATIONS.readOnlyHint, false);
    for (const name of MCP_WRITE_TOOLS) {
      assert.doesNotMatch(server, new RegExp(`"${name}"[\\s\\S]{0,400}MCP_READ_ANNOTATIONS`));
    }
  });

  it("réserve mcp.execute aux 6 outils execute", () => {
    assert.equal(MCP_EXECUTE_ANNOTATIONS.readOnlyHint, false);
    assert.deepEqual(MCP_EXECUTE_SECURITY[0]?.scopes, ["mcp.read", "mcp.write", "mcp.execute"]);
    for (const name of MCP_EXECUTE_PREPARED_NAMES) {
      assert.match(server, new RegExp(`"${name}"[\\s\\S]{0,500}MCP_EXECUTE_SECURITY`));
    }
    for (const name of MCP_WRITE_TOOLS) {
      assert.doesNotMatch(server, new RegExp(`"${name}"[\\s\\S]{0,500}MCP_EXECUTE_SECURITY`));
    }
  });

  it("déclare securitySchemes oauth2 par outil, sans noauth", () => {
    for (const name of MCP_READ_TOOLS) {
      assert.match(server, new RegExp(`"${name}"[\\s\\S]{0,500}MCP_READ_SECURITY`));
    }
    for (const name of MCP_WRITE_TOOLS) {
      assert.match(server, new RegExp(`"${name}"[\\s\\S]{0,500}MCP_WRITE_SECURITY`));
      assert.doesNotMatch(server, new RegExp(`"${name}"[\\s\\S]{0,500}MCP_READ_SECURITY`));
    }
    assert.doesNotMatch(server, /type:\s*"noauth"/);
  });
});
