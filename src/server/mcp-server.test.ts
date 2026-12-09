import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "../features/mcp/tools.ts";

const server = readFileSync(new URL("./mcp-server.ts", import.meta.url), "utf8");
const read = readFileSync(new URL("./mcp-read.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
const auth = readFileSync(new URL("./mcp-auth.ts", import.meta.url), "utf8");

describe("contrat serveur MCP 01B.1", () => {
  it("enregistre les neuf outils de lecture", () => {
    for (const name of MCP_READ_TOOLS) {
      assert.match(server, new RegExp(`"${name}"`));
    }
  });

  it("n'enregistre ni écriture ni exécution", () => {
    for (const name of [...MCP_WRITE_TOOLS, ...MCP_EXECUTE_TOOLS]) {
      assert.doesNotMatch(server, new RegExp(`"${name}"`));
      assert.doesNotMatch(read, new RegExp(`"${name}"`));
    }
  });

  it("n'importe aucun fournisseur payant", () => {
    for (const source of [server, read, route, auth]) {
      assert.doesNotMatch(source, /@fal-ai|@anthropic-ai|elevenlabs|generateScript|generateVoice|startRender|queue\.submit/);
    }
  });

  it("n'expose pas de métadonnées OAuth", () => {
    assert.doesNotMatch(route, /withMcpAuth|oauth-protected-resource|protectedResourceHandler/);
    assert.doesNotMatch(auth, /oauth-protected-resource|WWW-Authenticate/);
  });
});
