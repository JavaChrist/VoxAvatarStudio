import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MCP_EXECUTE_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "../features/mcp/tools.ts";

const server = readFileSync(new URL("./mcp-server.ts", import.meta.url), "utf8");
const read = readFileSync(new URL("./mcp-read.ts", import.meta.url), "utf8");
const write = readFileSync(new URL("./mcp-write.ts", import.meta.url), "utf8");
const budget = readFileSync(new URL("./mcp-budget.ts", import.meta.url), "utf8");
const importTool = readFileSync(new URL("./mcp-import.ts", import.meta.url), "utf8");
const inspectTool = readFileSync(new URL("./mcp-inspect.ts", import.meta.url), "utf8");
const budgetServer = readFileSync(new URL("./budget.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
const auth = readFileSync(new URL("./mcp-auth.ts", import.meta.url), "utf8");
const session = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
const authorizeForm = readFileSync(new URL("../app/oauth/autoriser/AuthorizeForm.tsx", import.meta.url), "utf8");
const authorizeHttp = readFileSync(new URL("../features/mcp/oauth/http.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
const projects = readFileSync(new URL("./projects.ts", import.meta.url), "utf8");

describe("contrat serveur MCP", () => {
  it("enregistre les outils de lecture y compris le budget", () => {
    for (const name of MCP_READ_TOOLS) {
      assert.match(server, new RegExp(`"${name}"`));
    }
  });

  it("enregistre les outils d'écriture 01B.2", () => {
    for (const name of MCP_WRITE_TOOLS) {
      assert.match(server, new RegExp(`"${name}"`));
      const fn = `tool${name.split("_").map((part) => part[0]!.toUpperCase() + part.slice(1)).join("")}`;
      assert.match(`${write}\n${budget}\n${importTool}`, new RegExp(fn));
    }
  });

  it("n'enregistre aucune suppression définitive ni cancel_job", () => {
    assert.doesNotMatch(server, /"cancel_job"/);
    assert.doesNotMatch(read, /"cancel_job"/);
    assert.doesNotMatch(write, /"cancel_job"/);
    assert.doesNotMatch(server, /delete_project|delete_folder/);
    assert.doesNotMatch(write, /deleteProject|deleteFolder|deleteProjects/);
    for (const name of MCP_EXECUTE_TOOLS.filter((tool) => tool !== "cancel_job")) {
      assert.doesNotMatch(read, new RegExp(`"${name}"`));
      assert.doesNotMatch(write, new RegExp(`"${name}"`));
    }
  });

  it("expose inspect_media en lecture sans fournisseur payant ni FFmpeg", () => {
    assert.match(server, /"inspect_media"/);
    assert.match(inspectTool, /MCP_INSPECT_URL_TTL_SECONDS/);
    assert.match(inspectTool, /ffmpeg_absent_mcp_runtime|contactSheetUnavailable/);
    assert.doesNotMatch(inspectTool, /@fal-ai|elevenlabs|ffmpeg/);
  });

  it("protège l'import contre le DNS rebinding et nettoie les fichiers incomplets", () => {
    assert.match(importTool, /cleanupStaleMcpImports/);
    assert.match(importTool, /tmp-mcp-imports/);
    assert.match(importTool, /importDispatcher/);
    assert.match(importTool, /lookupAllFamilies/);
    assert.match(importTool, /stagedPath/);
    assert.match(importTool, /applyImportConnectLookup/);
  });

  it("n'importe aucun fournisseur payant", () => {
    for (const source of [server, read, write, budget, route, auth, inspectTool]) {
      assert.doesNotMatch(source, /@fal-ai|@anthropic-ai|elevenlabs|generateScript|generateVoice|startRender|queue\.submit/);
    }
  });

  it("annonce OAuth via WWW-Authenticate sans withMcpAuth", () => {
    assert.doesNotMatch(route, /withMcpAuth|protectedResourceHandler/);
    assert.match(auth, /www-authenticate/);
    assert.match(auth, /invalid_token/);
    assert.match(auth, /insufficient_scope/);
    assert.match(auth, /shouldAdvertiseOauthChallenge/);
    assert.match(auth, /classifyPresentedStaticToken/);
    assert.match(auth, /decideStaticMcpAuth/);
    assert.match(server, /MCP_READ_ANNOTATIONS/);
    assert.match(server, /MCP_WRITE_SECURITY/);
    assert.match(server, /MCP_CLIP_REMOVE_ANNOTATIONS/);
  });

  it("borne toute lecture métier à l'uid MCP", () => {
    assert.match(read, /listProjectCards\(identity\.uid\)/);
    assert.match(read, /listFolders\(identity\.uid\)/);
    assert.match(read, /const \{ uid \} = mcpIdentity\(\);\s*return getProject\(uid, projectId\)/s);
    assert.match(read, /listMediaForUser\(\{ uid: identity\.uid, email: identity\.email \}/);
    assert.match(projects, /if \(!snapshot\.exists \|\| snapshot\.get\("ownerUid"\) !== uid\) return null/);
  });

  it("interdit le jeton MCP sur les routes REST", () => {
    assert.match(session, /if \(looksLikeMcpToken\(token\)\) return null/);
    assert.match(auth, /looksLikeMcpAccessJwt/);
    assert.match(auth, /tokensMatch\(token, process\.env\.VOX_API_TOKEN/);
    assert.match(auth, /if \(tokensMatch\(token, process\.env\.VOX_API_TOKEN/);
    assert.match(auth, /export function looksLikeMcpToken/);
  });

  it("laisse publics MCP, OAuth et well-known", () => {
    assert.match(proxy, /api\/mcp/);
    assert.match(proxy, /api\/oauth/);
    assert.match(proxy, /oauth\//);
    assert.match(proxy, /well-known/);
  });

  it("sépare le catalogue lecture du catalogue écriture", () => {
    assert.match(route, /hasMcpExecute\(auth\.identity\.scopes\)/);
    assert.match(route, /hasMcpWrite\(auth\.identity\.scopes\)/);
    assert.match(route, /mcpExecuteHandler/);
    assert.match(server, /mcpReadHandler = createMcpHandler\(\(server\) => registerRead/);
    assert.doesNotMatch(server, /mcpReadHandler = createMcpHandler\(\(server\) => \{\s*registerRead[\s\S]*registerWrite/m);
  });

  it("n'accorde write au jeton principal que via VOX_MCP_SCOPES", () => {
    assert.match(auth, /looksLikeWriteMcpToken/);
    assert.match(auth, /scopesForStaticGrant\("write", process\.env\.VOX_MCP_SCOPES\)/);
    assert.match(auth, /scopesForStaticGrant\("read", process\.env\.VOX_MCP_SCOPES\)/);
    assert.doesNotMatch(auth, /mcpAndRestSecretsConflict\(primary, write\)/);
    assert.match(auth, /mcpRevokedFlag\(process\.env\.VOX_MCP_REVOKED\)/);
    assert.match(auth, /resolveOauthIdentity/);
  });

  it("conserve l'archive budgétaire à la suppression de projet", () => {
    assert.match(projects, /expenseArchive/);
    assert.match(projects, /projectDeletedAt/);
    assert.doesNotMatch(projects, /recursiveDelete\(budgetRef\)/);
  });

  it("efface les dépenses d'un projet vivant sans recréditer l'enveloppe", () => {
    assert.match(budgetServer, /clearProjectExpenses/);
    assert.match(budgetServer, /expensesClearedAt/);
    assert.doesNotMatch(budgetServer, /project_active/);
    assert.doesNotMatch(budgetServer, /purgeDeletedProjectHistory/);
  });

  it("lit la demande budgétaire avant d'écrire l'enveloppe", () => {
    const fn = budgetServer.slice(budgetServer.indexOf("export async function applyGrant"), budgetServer.indexOf("export async function rejectBudgetRequest"));
    const lastGet = fn.lastIndexOf("transaction.get");
    const firstSet = fn.indexOf("transaction.set");
    assert.ok(lastGet >= 0 && firstSet > lastGet);
    assert.doesNotMatch(fn.slice(firstSet), /transaction\.get/);
  });

  it("réserve l'enveloppe au grantor VOX_MCP_UID et isole par ownerUid", () => {
    assert.match(budgetServer, /isBudgetGrantor/);
    assert.match(budgetServer, /budgetRequestDocId/);
    assert.match(budgetServer, /error: "forbidden"/);
    assert.match(budget, /authorized: false/);
    assert.doesNotMatch(server, /authorize_project_budget|grant_project_budget/);
    assert.match(server, /nouveau budget total souhaité/);
  });

  it("raccorde les routes payantes Studio au même moteur de réserve", () => {
    const voice = readFileSync(new URL("../app/api/projects/[id]/voice/route.ts", import.meta.url), "utf8");
    const video = readFileSync(new URL("../app/api/projects/[id]/video/route.ts", import.meta.url), "utf8");
    const script = readFileSync(new URL("../app/api/projects/[id]/script/route.ts", import.meta.url), "utf8");
    const adjust = readFileSync(new URL("../app/api/projects/[id]/script/adjust/route.ts", import.meta.url), "utf8");
    const inserts = readFileSync(new URL("../app/api/projects/[id]/inserts/[scene]/generate/route.ts", import.meta.url), "utf8");
    const render = readFileSync(new URL("../app/api/projects/[id]/render/route.ts", import.meta.url), "utf8");
    const fal = readFileSync(new URL("../app/api/webhooks/fal/route.ts", import.meta.url), "utf8");
    for (const source of [voice, video, script, adjust, inserts, render]) {
      assert.match(source, /runStudioPaid/);
    }
    assert.match(adjust, /operation: "adjust_script"/);
    assert.match(fal, /settleAvatarSpend/);
    assert.match(video, /settleMode: "deferred"/);
  });

  it("n'accorde mcp.execute OAuth que via le consentement POST, pas le scope caché", () => {
    assert.match(authorizeForm, /const \[grantExecute, setGrantExecute\] = useState\(false\)/);
    assert.match(authorizeForm, /grant_execute/);
    assert.doesNotMatch(authorizeForm, /HIDDEN = \[[^\]]*grant_execute/s);
    assert.match(authorizeHttp, /scopesAfterOauthConsent/);
    assert.match(authorizeHttp, /oauthExecuteConsentGranted\(inspection\.query\.get\(OAUTH_EXECUTE_CONSENT_FIELD\)\)/);
  });

  it("compare updatedAt dans la transaction Firestore", () => {
    assert.match(projects, /export async function commitOwnedProject/);
    assert.match(projects, /if \(project\.updatedAt !== expectedUpdatedAt\)/);
    assert.match(projects, /runTransaction/);
    assert.match(write, /commitOwnedProject\(identity\.uid/);
    assert.match(write, /clientOperationId/);
  });
});
