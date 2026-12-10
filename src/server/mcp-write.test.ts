import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const write = readFileSync(new URL("./mcp-write.ts", import.meta.url), "utf8");
const idem = readFileSync(new URL("./mcp-idempotency.ts", import.meta.url), "utf8");
const log = readFileSync(new URL("./mcp-log.ts", import.meta.url), "utf8");
const settings = readFileSync(new URL("../features/projects/ProjectSettings.tsx", import.meta.url), "utf8");
const scriptUi = readFileSync(new URL("../features/projects/ScriptEditor.tsx", import.meta.url), "utf8");
const appearanceUi = readFileSync(new URL("../features/projects/CharacterPanel.tsx", import.meta.url), "utf8");
const library = readFileSync(new URL("../features/projects/ProjectLibrary.tsx", import.meta.url), "utf8");
const projectRoute = readFileSync(new URL("../app/api/projects/[id]/route.ts", import.meta.url), "utf8");
const scriptRoute = readFileSync(new URL("../app/api/projects/[id]/script/route.ts", import.meta.url), "utf8");
const appearanceRoute = readFileSync(new URL("../app/api/projects/[id]/appearance/route.ts", import.meta.url), "utf8");

describe("écritures MCP 01B.2", () => {
  it("exige expectedUpdatedAt et clientOperationId", () => {
    assert.match(write, /isIsoTimestamp\(input\.expectedUpdatedAt\)/);
    assert.match(write, /clientOperationId/);
    assert.match(write, /claimMcpOperation/);
    assert.match(write, /mcpRequestFingerprint/);
    assert.match(idem, /mcpIdempotency/);
    assert.match(idem, /runTransaction/);
    assert.match(idem, /ownerUid/);
  });

  it("valide les médias via saveTimeline", () => {
    assert.match(write, /saveTimeline\(/);
    assert.doesNotMatch(write, /deleteProject|deleteFolder|deleteProjects/);
  });

  it("journalise sans secret", () => {
    assert.match(log, /assistantId/);
    assert.match(log, /mcpSafeMeta/);
    assert.doesNotMatch(write, /Authorization|VOX_MCP_TOKEN|signedUrl/);
  });

  it("aligne un clip MCP sur les défauts Studio et transmet le placement", () => {
    assert.match(write, /snapStart/);
    assert.match(write, /sourceSeconds/);
    assert.match(write, /trim/);
    assert.match(write, /layout/);
    assert.doesNotMatch(write, /object-cover|objectFit/);
  });

  it("accepte showTitle sans exiger showCaptions dans le même appel", () => {
    assert.match(write, /input\.showTitle \?\? project\.showTitle/);
    assert.match(write, /input\.showCaptions \?\? project\.showCaptions/);
  });

  it("fait participer le Studio au contrôle de version", () => {
    for (const source of [settings, scriptUi, appearanceUi, library]) {
      assert.match(source, /expectedUpdatedAt/);
    }
    for (const source of [projectRoute, scriptRoute, appearanceRoute]) {
      assert.match(source, /commitOwnedProject/);
    }
  });
});
