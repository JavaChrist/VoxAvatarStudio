import "server-only";
import { hasMcpExecute, mcpExecuteRegistrationAllowed } from "@/features/mcp/scopes";
import { MCP_EXECUTE_CATALOG, MCP_EXECUTE_PREPARED_NAMES, type McpExecutePreparedName } from "@/features/mcp/execute-catalog";
import { clientOperationId } from "@/features/mcp/concurrency";
import { mcpRequestFingerprint } from "@/features/mcp/idempotency";
import { presentProject, stripSignedUrls } from "@/features/mcp/views";
import { isStoredId } from "@/features/projects/organization";
import { parseScriptMode } from "@/features/projects/script-prompt";
import { durationFit, hasPartnerLines } from "@/features/projects/script";
import { appearanceCharacter } from "@/features/projects/appearance";
import { VIDEO_FORMATS, type VideoFormat } from "@/features/projects/schema";
import { isCompositionFormat, usesClassicShort } from "@/features/projects/timeline";
import { estimateAvatarCostUsd, estimateInsertCostUsd, estimateExportCostUsd, exportIsMetered, conservativeScriptHoldUsd, estimateScriptCostUsd } from "@/features/projects/pricing";
import { usdToMicros } from "@/features/budget/money";
import { estimateVoiceCostUsd, isVoiceStale, voiceBilledCharacters, voiceCharacter } from "@/features/projects/voice";
import { cleanImageDescription, parseSceneIndex } from "@/features/projects/inserts";
import { readAnimationPrompt } from "@/features/projects/animation";
import { hasEnv } from "./env";
import { isVoiceReady } from "./character-voices";
import { errorCode } from "./firebase-admin";
import { mcpIdentity } from "./mcp-context";
import { abortMcpOperation, claimMcpOperation, completeMcpOperation } from "./mcp-idempotency";
import { logMcpCall } from "./mcp-log";
import { getProject, saveAnimationPrompt, saveAvatar, saveRender, saveScript, saveVoice } from "./projects";
import { runStudioPaid, SpendBusyError } from "./spend";
import { SCRIPT_ERROR_STATUS, ScriptGenerationError, adjustScript, generateScript } from "./script-generation";
import { isScriptBusy, isVideoBusy, isVoiceBusy, isRenderBusy, withScriptLock, withVoiceLock, withVideoLock, withRenderLock } from "./script-lock";
import { VoiceGenerationError, generateVoice } from "./voice";
import { AvatarGenerationError, startAvatar } from "./video";
import { hasActiveProjectAvatar } from "@/features/projects/video";
import { hasActiveRenderList } from "@/features/projects/render";
import { ImageGenerationError } from "./image-generation";
import { generateInsert, InsertError, toInsertViews } from "./inserts";
import { RenderError, startMontageRender, startRender } from "./render";

/**
 * Outils execute 01D.2. Enregistrés seulement si mcpExecuteRegistrationAllowed().
 * Même moteur que le Studio REST (runStudioPaid). cancel_job hors lot.
 */

export const MCP_EXECUTE_PREPARED = MCP_EXECUTE_PREPARED_NAMES;

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, true);
const missing = () => json({ error: "not_found" }, true);

function disabled(name: McpExecutePreparedName): ToolJson {
  return json(
    {
      error: "execute_disabled",
      tool: name,
      message: "mcp.execute n'est pas actif sur ce jeton. Les grants OAuth déjà émis restent read+write jusqu'à une nouvelle autorisation.",
      catalog: MCP_EXECUTE_CATALOG.map((item) => item.name),
    },
    true,
  );
}

function requireExecute(name: McpExecutePreparedName): ToolJson | null {
  if (!mcpExecuteRegistrationAllowed()) return disabled(name);
  const identity = mcpIdentity();
  if (!hasMcpExecute(identity.scopes)) return disabled(name);
  return null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withIdempotency(
  tool: string,
  key: string,
  fingerprintPayload: unknown,
  run: () => Promise<ToolJson>,
): Promise<ToolJson> {
  const identity = mcpIdentity();
  const fingerprint = mcpRequestFingerprint(fingerprintPayload);
  const claimInput = {
    uid: identity.uid,
    assistantId: identity.assistantId,
    tool,
    clientOperationId: key,
    fingerprint,
  };
  let claim = await claimMcpOperation(claimInput);
  for (let attempt = 0; attempt < 4 && claim.kind === "in_progress"; attempt += 1) {
    await wait(150);
    claim = await claimMcpOperation(claimInput);
  }
  if (claim.kind === "replay") {
    logMcpCall(identity, tool, { operationId: key, resource: claim.resource, result: "idempotent_replay" });
    return json(claim.result);
  }
  if (claim.kind === "conflict") return json({ error: "idempotency_conflict" }, true);
  if (claim.kind === "forbidden") return missing();
  if (claim.kind === "in_progress") return json({ error: "in_progress" }, true);
  try {
    const result = await run();
    if (result.isError) {
      await abortMcpOperation(claimInput);
      return result;
    }
    const parsed = JSON.parse(result.content[0]?.text ?? "null") as unknown;
    const resource =
      parsed && typeof parsed === "object" && typeof (parsed as { project?: { id?: unknown } }).project?.id === "string"
        ? (parsed as { project: { id: string } }).project.id
        : claim.resourceId;
    const completed = await completeMcpOperation({ ...claimInput, resource, result: parsed });
    if (completed.kind === "conflict") return json({ error: "idempotency_conflict" }, true);
    return result;
  } catch (error) {
    await abortMcpOperation(claimInput);
    throw error;
  }
}

function actor() {
  const identity = mcpIdentity();
  return { type: "assistant" as const, id: identity.assistantId };
}

function paidError(error: string): ToolJson {
  return json({ error, poll: "get_generation_status" }, true);
}

const isFormat = (value: unknown): value is VideoFormat =>
  typeof value === "string" && (VIDEO_FORMATS as readonly string[]).includes(value);

export async function toolGenerateScript(input: {
  projectId: string;
  clientOperationId: string;
  mode?: string;
  sourceText?: string;
}): Promise<ToolJson> {
  const blocked = requireExecute("generate_script");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "generate_script", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key) return invalid("projectId or clientOperationId");
  if (!hasEnv("ANTHROPIC_API_KEY")) return json({ error: "not_configured" }, true);
  const mode = parseScriptMode(input.mode);
  const sourceText = typeof input.sourceText === "string" ? input.sourceText.trim() : "";
  if (mode === "manual") return invalid("mode");
  if (mode === "adaptation" && sourceText.length < 3) return invalid("sourceText");
  return withIdempotency("generate_script", key, input, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    const estimateMicros = usdToMicros(conservativeScriptHoldUsd() * 2);
    if (estimateMicros == null || estimateMicros <= 0) return json({ error: "invalid_amount" }, true);
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: "generate_script",
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        submit: async ({ markSubmitted }) => {
          const locked = await withScriptLock(input.projectId, async () =>
            saveScript(input.projectId, await generateScript(project, { mode, sourceText, onBilledAttempt: markSubmitted })),
          );
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: (saved) => {
          const usage = saved.script?.usage;
          if (!usage) return null;
          return usdToMicros(estimateScriptCostUsd(usage.inputTokens, usage.outputTokens));
        },
      });
      if (!paid.ok) return paidError(paid.error);
      return json({ project: presentProject(paid.result), holdId: paid.holdId, poll: "get_generation_status" });
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "in_progress" }, true);
      if (error instanceof ScriptGenerationError) return json({ error: error.code, status: SCRIPT_ERROR_STATUS[error.code] }, true);
      console.error("[mcp] generate_script", errorCode(error));
      return json({ error: "server_error" }, true);
    }
  });
}

export async function toolAdjustScript(input: { projectId: string; clientOperationId: string }): Promise<ToolJson> {
  const blocked = requireExecute("adjust_script");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "adjust_script", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key) return invalid("projectId or clientOperationId");
  if (!hasEnv("ANTHROPIC_API_KEY")) return json({ error: "not_configured" }, true);
  return withIdempotency("adjust_script", key, input, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    const current = project.script;
    if (!current) return json({ error: "no_script" }, true);
    if (durationFit(current.estimatedSeconds, current.targetSeconds) === "ok") {
      return json({ project: presentProject(project), attempts: 0, fit: "ok" });
    }
    const estimateMicros = usdToMicros(conservativeScriptHoldUsd() * 2);
    if (estimateMicros == null || estimateMicros <= 0) return json({ error: "invalid_amount" }, true);
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: "adjust_script",
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        submit: async ({ markSubmitted }) => {
          const locked = await withScriptLock(input.projectId, async () => {
            const { script, attempts } = await adjustScript(project, current, { onBilledAttempt: markSubmitted });
            const saved = script === current ? project : await saveScript(input.projectId, script);
            return { project: saved, attempts, fit: durationFit(script.estimatedSeconds, script.targetSeconds) };
          });
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: ({ project: saved }) => {
          const before = current.usage ?? { inputTokens: 0, outputTokens: 0 };
          const after = saved.script?.usage;
          if (!after) return null;
          const inputTokens = after.inputTokens - before.inputTokens;
          const outputTokens = after.outputTokens - before.outputTokens;
          if (inputTokens < 0 || outputTokens < 0) return null;
          return usdToMicros(estimateScriptCostUsd(inputTokens, outputTokens));
        },
      });
      if (!paid.ok) return paidError(paid.error);
      return json({ ...paid.result, project: presentProject(paid.result.project), holdId: paid.holdId, poll: "get_generation_status" });
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "in_progress" }, true);
      if (error instanceof ScriptGenerationError) return json({ error: error.code }, true);
      console.error("[mcp] adjust_script", errorCode(error));
      return json({ error: "server_error" }, true);
    }
  });
}

export async function toolGenerateVoice(input: { projectId: string; clientOperationId: string }): Promise<ToolJson> {
  const blocked = requireExecute("generate_voice");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "generate_voice", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key) return invalid("projectId or clientOperationId");
  return withIdempotency("generate_voice", key, input, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    if (!(await isVoiceReady(voiceCharacter(project.appearance)))) return json({ error: "not_configured" }, true);
    if (!project.script) return json({ error: "script_missing" }, true);
    if (project.partner && hasPartnerLines(project.script.scenes) && !(await isVoiceReady(appearanceCharacter(project.partner)))) {
      return json({ error: "not_configured" }, true);
    }
    if (isScriptBusy(input.projectId)) return json({ error: "in_progress" }, true);
    if (isVideoBusy(input.projectId) || hasActiveProjectAvatar(project)) return json({ error: "video_in_progress" }, true);
    if (isRenderBusy(input.projectId) || hasActiveRenderList(project.renderLibrary)) return json({ error: "render_in_progress" }, true);
    // Réserver ce qui sera facturé : une scène dite à deux voix compte deux fois, comme à la régularisation.
    const characters = voiceBilledCharacters(project.script, project.partner);
    const estimateMicros = usdToMicros(estimateVoiceCostUsd(characters));
    if (estimateMicros == null || estimateMicros <= 0) return json({ error: "invalid_amount" }, true);
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: "generate_voice",
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        submit: async ({ markSubmitted }) => {
          const locked = await withVoiceLock(input.projectId, async () => saveVoice(input.projectId, await generateVoice(project, { onBilledAttempt: markSubmitted })));
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: (saved) => usdToMicros(estimateVoiceCostUsd(saved.voice?.characters ?? characters)) ?? estimateMicros,
      });
      if (!paid.ok) return paidError(paid.error);
      return json({ project: presentProject(paid.result), holdId: paid.holdId, poll: "get_generation_status" });
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "in_progress", poll: "get_generation_status" }, true);
      if (error instanceof VoiceGenerationError) return json({ error: error.code, poll: "get_generation_status" }, true);
      console.error("[mcp] generate_voice", errorCode(error));
      return json({ error: "server_error", poll: "get_generation_status" }, true);
    }
  });
}

export async function toolGenerateAvatarVideo(input: {
  projectId: string;
  format: string;
  clientOperationId: string;
  animationPrompt?: string;
}): Promise<ToolJson> {
  const blocked = requireExecute("generate_avatar_video");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "generate_avatar_video", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key || !isFormat(input.format)) return invalid("projectId, format or clientOperationId");
  if (!hasEnv("FAL_KEY")) return json({ error: "not_configured" }, true);
  const format = input.format;
  return withIdempotency("generate_avatar_video", key, input, async () => {
    let project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    if (input.animationPrompt !== undefined) {
      const animationPrompt = readAnimationPrompt(input.animationPrompt);
      if (animationPrompt === null) return invalid("animationPrompt");
      project = await saveAnimationPrompt(input.projectId, animationPrompt);
    }
    if (!project.voice) return json({ error: "voice_missing" }, true);
    if (isVoiceStale(project.voice, project.script, project.appearance, project.partner)) return json({ error: "voice_stale" }, true);
    if (isVoiceBusy(input.projectId)) return json({ error: "in_progress" }, true);
    const estimateMicros = usdToMicros(estimateAvatarCostUsd(project.voice.durationSeconds));
    if (estimateMicros == null || estimateMicros <= 0) return json({ error: "invalid_amount" }, true);
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: `generate_avatar_video:${format}`,
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        settleMode: "deferred",
        submit: async ({ markSubmitted, holdId }) => {
          const locked = await withVideoLock(input.projectId, async () => {
            // Par MCP, un seul clip couvrant toute la voix : le découpage par réplique se pilote depuis le studio.
            const video = await startAvatar(project, format, null, null, { onBilledAttempt: markSubmitted });
            return saveAvatar(input.projectId, { ...video, holdId });
          });
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: () => null,
      });
      if (!paid.ok) return paidError(paid.error);
      return json({ project: presentProject(paid.result), holdId: paid.holdId, poll: "get_generation_status" });
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "in_progress", poll: "get_generation_status" }, true);
      if (error instanceof AvatarGenerationError) return json({ error: error.code, poll: "get_generation_status" }, true);
      console.error("[mcp] generate_avatar_video", errorCode(error));
      return json({ error: "server_error", poll: "get_generation_status" }, true);
    }
  });
}

export async function toolGenerateInserts(input: {
  projectId: string;
  scene: number;
  description: string;
  clientOperationId: string;
}): Promise<ToolJson> {
  const blocked = requireExecute("generate_inserts");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "generate_inserts", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  const scene = parseSceneIndex(typeof input.scene === "number" ? String(input.scene) : input.scene);
  const description = cleanImageDescription(input.description);
  if (!isStoredId(input.projectId) || !key || scene === null || !description) return invalid("projectId, scene, description or clientOperationId");
  return withIdempotency("generate_inserts", key, input, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    const estimateMicros = usdToMicros(estimateInsertCostUsd(1));
    if (estimateMicros == null || estimateMicros <= 0) return json({ error: "invalid_amount" }, true);
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: "generate_inserts",
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        submit: async ({ markSubmitted }) => {
          const locked = await withRenderLock(project.id, () => generateInsert(identity.uid, project, scene, description, { onBilledAttempt: markSubmitted }));
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: () => estimateMicros,
      });
      if (!paid.ok) return paidError(paid.error);
      return json(
        stripSignedUrls({ inserts: await toInsertViews(paid.result.inserts), holdId: paid.holdId, poll: "get_generation_status" }),
      );
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "image_busy" }, true);
      if (error instanceof ImageGenerationError || error instanceof InsertError) return json({ error: error.code }, true);
      console.error("[mcp] generate_inserts", errorCode(error));
      return json({ error: "server_error" }, true);
    }
  });
}

export async function toolStartExport(input: { projectId: string; format: string; clientOperationId: string }): Promise<ToolJson> {
  const blocked = requireExecute("start_export");
  if (blocked) return blocked;
  const identity = mcpIdentity();
  logMcpCall(identity, "start_export", { projectId: input.projectId });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key || !isCompositionFormat(input.format)) {
    return invalid("projectId, format or clientOperationId");
  }
  if (!hasEnv("GITHUB_RENDER_TOKEN")) return json({ error: "not_configured" }, true);
  return withIdempotency("start_export", key, input, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    const format = input.format;
    if (usesClassicShort(project) && !isFormat(format)) return invalid("format");
    if (!usesClassicShort(project) && !isCompositionFormat(format)) return invalid("format");
    if (isVoiceBusy(input.projectId) || isVideoBusy(input.projectId)) return json({ error: "in_progress" }, true);
    const estimateUsd = estimateExportCostUsd();
    const estimateMicros = usdToMicros(estimateUsd) ?? 0;
    try {
      const paid = await runStudioPaid({
        uid: identity.uid,
        projectId: input.projectId,
        operation: "start_export",
        estimateMicros,
        actor: actor(),
        clientOperationId: key,
        submit: async ({ markSubmitted }) => {
          if (exportIsMetered()) markSubmitted();
          const locked = await withRenderLock(input.projectId, async () => {
            if (usesClassicShort(project)) {
              if (!isFormat(format)) throw new RenderError("format_invalid", "format");
              return saveRender(input.projectId, await startRender(project, format, null, null, null, { mode: "decor" }));
            }
            if (!isCompositionFormat(format)) throw new RenderError("format_invalid", "format");
            return saveRender(input.projectId, await startMontageRender(identity.uid, project, format, { mode: "decor" }));
          });
          if (!locked) throw new SpendBusyError();
          return locked.value;
        },
        actualMicros: () => estimateMicros,
      });
      if (!paid.ok) return paidError(paid.error);
      return json({ project: presentProject(paid.result), holdId: paid.holdId, poll: "get_generation_status" });
    } catch (error) {
      if (error instanceof SpendBusyError) return json({ error: "in_progress", poll: "get_generation_status" }, true);
      if (error instanceof RenderError) return json({ error: error.code, poll: "get_generation_status" }, true);
      console.error("[mcp] start_export", errorCode(error));
      return json({ error: "server_error", poll: "get_generation_status" }, true);
    }
  });
}

export { mcpExecuteRegistrationAllowed };
