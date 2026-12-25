import "server-only";
import { randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { validateAppearanceInput, type Pose } from "@/features/projects/appearance";
import { readAnimationPrompt } from "@/features/projects/animation";
import { clientOperationId, isIsoTimestamp } from "@/features/mcp/concurrency";
import { mcpRequestFingerprint } from "@/features/mcp/idempotency";
import { presentFolder, presentProject, stripSignedUrls } from "@/features/mcp/views";
import { emptyTimelineV2, applyItemDiagnosed, draftFromProject, draftToPayload, moveItem, parseMontageCreate, parseSaveBody, removeItem, snapStart, updateItem } from "@/features/montage/edit";
import { clipSecondsWithinSource, snapTimelineSeconds } from "@/features/montage/media-duration";
import { isStoredId } from "@/features/projects/organization";
import { DURATION_PRESETS, validateProjectInput, type DurationPreset, type Project, type Tone } from "@/features/projects/schema";
import { toScene, totals, validateScriptEdit, type Script } from "@/features/projects/script";
import { CLIP_VOLUME_DEFAULT, TRACK_IDS, toTimelineV2, trackForClipType, type ClipType, type TimelineItem, type TrackId } from "@/features/projects/timeline";
import { voiceText } from "@/features/projects/voice";
import { hasActiveProjectAvatar } from "@/features/projects/video";
import { FolderActionError, createFolder, listFolders, updateFolder } from "./folders";
import { abortMcpOperation, claimMcpOperation, completeMcpOperation } from "./mcp-idempotency";
import { logMcpCall } from "./mcp-log";
import { mcpIdentity } from "./mcp-context";
import { commitOwnedProject, createProject, getProject, saveTimeline } from "./projects";
import { isScriptBusy, isVideoBusy } from "./script-lock";

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, true);
const missing = () => json({ error: "not_found" }, true);
const conflict = () => json({ error: "conflict" }, true);

function opKey(input: { clientOperationId?: string }): string | null {
  if (input.clientOperationId === undefined) return null;
  return clientOperationId(input.clientOperationId);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withIdempotency(
  tool: string,
  key: string,
  fingerprintPayload: unknown,
  run: (resourceId: string) => Promise<ToolJson>,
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
    const result = await run(claim.resourceId);
    if (result.isError) {
      await abortMcpOperation(claimInput);
      return result;
    }
    const parsed = JSON.parse(result.content[0]?.text ?? "null") as unknown;
    const fromResult =
      parsed && typeof parsed === "object"
        ? typeof (parsed as { project?: { id?: unknown } }).project?.id === "string"
          ? (parsed as { project: { id: string } }).project.id
          : typeof (parsed as { folder?: { id?: unknown } }).folder?.id === "string"
            ? (parsed as { folder: { id: string } }).folder.id
            : claim.resourceId
        : claim.resourceId;
    const completed = await completeMcpOperation({ ...claimInput, resource: fromResult, result: parsed });
    if (completed.kind === "conflict") return json({ error: "idempotency_conflict" }, true);
    return result;
  } catch (error) {
    await abortMcpOperation(claimInput);
    throw error;
  }
}

function logWrite(tool: string, resource: string | null, result: string, extra: Record<string, unknown> = {}) {
  const identity = mcpIdentity();
  const operationId = typeof extra.operationId === "string" ? extra.operationId : randomBytes(8).toString("hex");
  logMcpCall(identity, tool, { operationId, resource, result, ...extra });
}

function targetSecondsOf(duration: DurationPreset): number {
  return DURATION_PRESETS.find((preset) => preset.id === duration)?.targetSeconds ?? 25;
}

function folderFail(error: unknown): ToolJson {
  if (error instanceof FolderActionError) {
    if (error.code === "not_found" || error.code === "not_owner") return missing();
    if (error.code === "conflict") return conflict();
    return json({ error: error.code, message: error.message }, true);
  }
  return json({ error: "server_error" }, true);
}

export async function toolCreateProject(input: {
  clientOperationId: string;
  kind?: "short" | "montage";
  topic: string;
  notes?: string;
  folderId?: string | null;
  compositionFormat?: string;
  tone?: Tone;
  duration?: DurationPreset;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  const key = opKey(input);
  if (!key) return invalid("clientOperationId");
  return withIdempotency(
    "create_project",
    key,
    {
      kind: input.kind ?? "short",
      topic: input.topic,
      notes: input.notes ?? "",
      folderId: input.folderId ?? null,
      compositionFormat: input.compositionFormat ?? null,
      tone: input.tone ?? null,
      duration: input.duration ?? null,
    },
    async (resourceId) => {
    const kind = input.kind === "montage" ? "montage" : "short";
    const rawFolderId = input.folderId === undefined ? undefined : input.folderId;
    if (rawFolderId !== undefined && rawFolderId !== null && !isStoredId(rawFolderId)) return invalid("folderId");
    try {
      if (kind === "montage") {
        const parsed = parseMontageCreate({
          topic: input.topic,
          notes: input.notes ?? "",
          compositionFormat: input.compositionFormat,
        });
        if (!parsed.ok) return json({ error: "invalid_input", fields: parsed.errors }, true);
        const project = await createProject(
          { uid: identity.uid, email: identity.email },
          {
            topic: parsed.topic,
            notes: parsed.notes,
            tone: "pedagogique",
            duration: "15-30",
            formats: ["9:16"],
          },
          rawFolderId,
          { kind: "montage", timeline: emptyTimelineV2(parsed.compositionFormat), id: resourceId },
        );
        logWrite("create_project", project.id, "ok", { operationId: key });
        return json({ project: presentProject(project) });
      }
      const parsed = validateProjectInput({
        topic: input.topic,
        notes: input.notes ?? "",
        tone: input.tone ?? "pedagogique",
        duration: input.duration ?? "15-30",
        formats: ["9:16"],
      });
      if (!parsed.ok) return json({ error: "invalid_input", fields: parsed.errors }, true);
      const project = await createProject({ uid: identity.uid, email: identity.email }, parsed.value, rawFolderId, { id: resourceId });
      logWrite("create_project", project.id, "ok", { operationId: key });
      return json({ project: presentProject(project) });
    } catch (error) {
      return folderFail(error);
    }
  });
}

export async function toolUpdateProject(input: {
  projectId: string;
  expectedUpdatedAt: string;
  notes?: string;
  tone?: Tone;
  duration?: DurationPreset;
  showTitle?: boolean;
  showCaptions?: boolean;
  animationPrompt?: string;
  folderId?: string | null;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.projectId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  if (input.folderId !== undefined && input.folderId !== null) {
    if (!isStoredId(input.folderId)) return invalid("folderId");
    const folders = await listFolders(identity.uid);
    if (!folders.some((folder) => folder.id === input.folderId)) return missing();
  }
  const committed = await commitOwnedProject(identity.uid, input.projectId, input.expectedUpdatedAt, (project) => {
    const patch: Record<string, unknown> = {};
    if (input.showTitle !== undefined || input.showCaptions !== undefined) {
      const showTitle = input.showTitle ?? project.showTitle;
      const showCaptions = input.showCaptions ?? project.showCaptions;
      if (typeof showTitle !== "boolean" || typeof showCaptions !== "boolean") {
        return { error: "invalid_input", status: 400 };
      }
      patch.showTitle = showTitle;
      patch.showCaptions = showCaptions;
    }
    if (input.animationPrompt !== undefined) {
      const animationPrompt = readAnimationPrompt(input.animationPrompt);
      if (animationPrompt === null) return { error: "invalid_input", status: 400 };
      patch.animationPrompt = animationPrompt;
    }
    if (input.notes !== undefined || input.tone !== undefined || input.duration !== undefined) {
      const parsed = validateProjectInput({
        topic: project.topic,
        formats: project.formats,
        notes: input.notes ?? project.notes,
        tone: input.tone ?? project.tone,
        duration: input.duration ?? project.duration,
      });
      if (!parsed.ok) return { error: "invalid_input", status: 400 };
      patch.notes = parsed.value.notes;
      patch.tone = parsed.value.tone;
      patch.duration = parsed.value.duration;
      if (project.script && parsed.value.duration !== project.duration) {
        patch["script.targetSeconds"] = targetSecondsOf(parsed.value.duration);
      }
    }
    if (input.folderId !== undefined) {
      if (input.folderId !== null && !isStoredId(input.folderId)) return { error: "invalid_input", status: 400 };
      patch.folderId = input.folderId;
    }
    if (Object.keys(patch).length === 0) return { error: "invalid_input", status: 400 };
    return patch;
  });
  if (!committed.ok) {
    if (committed.error === "conflict") return conflict();
    if (committed.error === "not_found") return missing();
    return json({ error: committed.error }, true);
  }
  logWrite("update_project", input.projectId, "ok");
  return json({ project: presentProject(committed.project) });
}

export async function toolCreateFolder(input: { clientOperationId: string; name: string; parentId?: string | null }): Promise<ToolJson> {
  const identity = mcpIdentity();
  const key = opKey(input);
  if (!key) return invalid("clientOperationId");
  return withIdempotency(
    "create_folder",
    key,
    { name: input.name, parentId: input.parentId ?? null },
    async (resourceId) => {
    const parentId = input.parentId === undefined ? null : input.parentId;
    if (parentId !== null && !isStoredId(parentId)) return invalid("parentId");
    try {
      const folder = await createFolder(identity.uid, input.name, parentId, resourceId);
      logWrite("create_folder", folder.id, "ok", { operationId: key });
      return json({ folder: presentFolder(folder) });
    } catch (error) {
      return folderFail(error);
    }
  });
}

export async function toolUpdateFolder(input: {
  folderId: string;
  expectedUpdatedAt: string;
  name?: string;
  parentId?: string | null;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.folderId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const patch: { name?: string; parentId?: string | null } = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.parentId !== undefined) {
    if (input.parentId !== null && !isStoredId(input.parentId)) return invalid("parentId");
    patch.parentId = input.parentId;
  }
  try {
    const folder = await updateFolder(identity.uid, input.folderId, patch, input.expectedUpdatedAt);
    logWrite("update_folder", input.folderId, "ok");
    return json({ folder: presentFolder(folder) });
  } catch (error) {
    return folderFail(error);
  }
}

export async function toolArchiveProject(input: { projectId: string; expectedUpdatedAt: string; archived: boolean }): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.projectId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const committed = await commitOwnedProject(identity.uid, input.projectId, input.expectedUpdatedAt, {
    archivedAt: input.archived ? FieldValue.serverTimestamp() : null,
  });
  if (!committed.ok) {
    if (committed.error === "conflict") return conflict();
    if (committed.error === "not_found") return missing();
    return json({ error: committed.error }, true);
  }
  logWrite("archive_project", input.projectId, "ok");
  return json({ project: presentProject(committed.project) });
}

export async function toolUpdateScript(input: {
  projectId: string;
  expectedUpdatedAt: string;
  title: string;
  scenes: { spokenText: string; visualIntent: string; shot?: string }[];
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.projectId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const parsed = validateScriptEdit({ title: input.title, scenes: input.scenes });
  if (!parsed.ok) return json({ error: "invalid_input", fields: parsed.errors }, true);
  if (isScriptBusy(input.projectId)) return json({ error: "in_progress" }, true);
  const committed = await commitOwnedProject(identity.uid, input.projectId, input.expectedUpdatedAt, (project) => {
    const scenes = parsed.value.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, scene.shot, scene.speaker));
    const now = new Date().toISOString();
    if (project.script) {
      const script: Script = {
        ...project.script,
        title: parsed.value.title,
        scenes,
        ...totals(scenes),
        model: "manual",
        mode: "manual",
        editedAt: now,
      };
      return {
        script,
        ...(voiceText(script) === voiceText(project.script) ? {} : { status: "script_ready" }),
      };
    }
    const script: Script = {
      title: parsed.value.title,
      scenes,
      ...totals(scenes),
      targetSeconds: targetSecondsOf(project.duration),
      model: "manual",
      mode: "manual",
      generatedAt: now,
      editedAt: now,
    };
    return { script, status: "script_ready" };
  });
  if (!committed.ok) {
    if (committed.error === "conflict") return conflict();
    if (committed.error === "not_found") return missing();
    return json({ error: committed.error }, true);
  }
  logWrite("update_script", input.projectId, "ok");
  return json({ project: presentProject(committed.project) });
}

export async function toolUpdateAppearance(input: {
  projectId: string;
  expectedUpdatedAt: string;
  outfit: string;
  pose: Pose;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.projectId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const parsed = validateAppearanceInput({ outfit: input.outfit, pose: input.pose });
  if (!parsed.ok) return json({ error: parsed.error }, true);
  const committed = await commitOwnedProject(identity.uid, input.projectId, input.expectedUpdatedAt, (project) => {
    if (isVideoBusy(project.id) || hasActiveProjectAvatar(project)) return { error: "video_in_progress", status: 409 };
    return { appearance: parsed.value };
  });
  if (!committed.ok) {
    if (committed.error === "conflict") return conflict();
    if (committed.error === "not_found") return missing();
    if (committed.error === "video_in_progress") return json({ error: "video_in_progress" }, true);
    return json({ error: committed.error }, true);
  }
  logWrite("update_appearance", input.projectId, "ok");
  return json({ project: presentProject(committed.project) });
}

async function persistTimeline(uid: string, projectId: string, expectedUpdatedAt: string, project: Project, items: TimelineItem[], extra?: { compositionFormat?: string; showCaptions?: boolean }) {
  const current = project.timeline.status === "valid" ? toTimelineV2(project.timeline.timeline) : toTimelineV2({ version: 2, fps: 30, items: [], compositionFormat: "16:9", showCaptions: true });
  const draft = {
    compositionFormat: extra?.compositionFormat ?? current.compositionFormat ?? "16:9",
    items,
    ...(current.soundtrack ? { soundtrack: current.soundtrack } : {}),
    showCaptions: extra?.showCaptions ?? current.showCaptions,
  };
  const payload = draftToPayload({
    compositionFormat: draft.compositionFormat as "16:9",
    items: draft.items,
    ...(draft.soundtrack ? { soundtrack: draft.soundtrack } : {}),
    ...(draft.showCaptions === true || draft.showCaptions === false ? { showCaptions: draft.showCaptions } : {}),
  });
  return saveTimeline(uid, projectId, expectedUpdatedAt, payload);
}

export async function toolUpdateTimeline(input: {
  projectId: string;
  expectedUpdatedAt: string;
  timeline: unknown;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(input.projectId) || !isIsoTimestamp(input.expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const parsed = parseSaveBody({ expectedUpdatedAt: input.expectedUpdatedAt, timeline: input.timeline });
  if (!parsed.ok) return json({ error: parsed.error }, true);
  const result = await saveTimeline(identity.uid, input.projectId, parsed.expectedUpdatedAt, parsed.payload);
  if (!result.ok) {
    if (result.error === "conflict") return conflict();
    if (result.error === "not_found") return missing();
    return json({ error: result.error }, true);
  }
  logWrite("update_timeline", input.projectId, "ok");
  return json({
    project: presentProject(result.project),
    timeline: stripSignedUrls(
      result.project.timeline.status === "valid" ? result.project.timeline.timeline : null,
    ),
  });
}

function asItem(raw: unknown, fallbackId: string): TimelineItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const type = data.type;
  if (type !== "video" && type !== "image" && type !== "audio" && type !== "title" && type !== "signature" && type !== "background" && type !== "music") {
    return null;
  }
  const start = snapStart(typeof data.start === "number" ? data.start : 0);
  const rawDuration = typeof data.durationSeconds === "number" ? data.durationSeconds : 0;
  const durationSeconds = clipSecondsWithinSource(rawDuration) ?? snapTimelineSeconds(rawDuration);
  const volume = typeof data.volume === "number" ? data.volume : CLIP_VOLUME_DEFAULT;
  const track = TRACK_IDS.includes(data.track as TrackId)
    ? (data.track as TrackId)
    : type === "background"
      ? "background"
      : type === "music"
        ? "music"
        : trackForClipType(type as ClipType);
  const item: TimelineItem = {
    id: typeof data.id === "string" && data.id ? data.id : fallbackId,
    track,
    type,
    start,
    durationSeconds,
    volume,
  };
  if (data.media && typeof data.media === "object") item.media = data.media as TimelineItem["media"];
  if (typeof data.title === "string") item.title = data.title;
  if (typeof data.signatureId === "string") item.signatureId = data.signatureId;
  if (typeof data.backgroundId === "string") item.backgroundId = data.backgroundId;
  if (typeof data.musicId === "string") item.musicId = data.musicId;
  if (typeof data.sourceSeconds === "number") item.sourceSeconds = data.sourceSeconds;
  else if ((type === "video" || type === "audio" || type === "image") && durationSeconds > 0) item.sourceSeconds = durationSeconds;
  if (data.trim && typeof data.trim === "object") item.trim = data.trim as TimelineItem["trim"];
  else if ((type === "video" || type === "audio") && durationSeconds > 0) item.trim = { start: 0, end: durationSeconds };
  if (typeof data.solidColor === "string") item.solidColor = data.solidColor;
  if (data.showCaptions === false || data.showCaptions === true) item.showCaptions = data.showCaptions;
  if (data.layout && typeof data.layout === "object") item.layout = data.layout as TimelineItem["layout"];
  if (data.titleStyle && typeof data.titleStyle === "object") item.titleStyle = data.titleStyle as TimelineItem["titleStyle"];
  if (Array.isArray(data.cues)) item.cues = data.cues as TimelineItem["cues"];
  if (Array.isArray(data.speakers)) item.speakers = data.speakers as TimelineItem["speakers"];
  return item;
}

async function withDraft(
  projectId: string,
  expectedUpdatedAt: string,
  mutate: (items: TimelineItem[], project: Project) => { ok: true; items: TimelineItem[] } | ToolJson,
): Promise<ToolJson> {
  const identity = mcpIdentity();
  if (!isStoredId(projectId) || !isIsoTimestamp(expectedUpdatedAt)) return invalid("expectedUpdatedAt");
  const project = await getProject(identity.uid, projectId);
  if (!project) return missing();
  if (project.updatedAt !== expectedUpdatedAt) return conflict();
  if ((project.kind ?? "short") !== "montage") return json({ error: "not_montage" }, true);
  const draft = draftFromProject(project.timeline);
  const mutated = mutate(draft.items, project);
  if (!("ok" in mutated) || mutated.ok !== true) return mutated as ToolJson;
  const saved = await persistTimeline(identity.uid, projectId, expectedUpdatedAt, project, mutated.items);
  if (!saved.ok) {
    if (saved.error === "conflict") return conflict();
    if (saved.error === "not_found") return missing();
    return json({ error: saved.error }, true);
  }
  return json({
    project: presentProject(saved.project),
    timeline: stripSignedUrls(saved.project.timeline.status === "valid" ? saved.project.timeline.timeline : null),
  });
}

export async function toolAddClip(input: { projectId: string; expectedUpdatedAt: string; clip: unknown }): Promise<ToolJson> {
  const result = await withDraft(input.projectId, input.expectedUpdatedAt, (items) => {
    const item = asItem(input.clip, `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
    if (!item) return invalid("clip");
    const placed = applyItemDiagnosed(items, item);
    if (!placed.ok) return json({ error: "invalid_timeline", message: placed.issue.body }, true);
    return { ok: true, items: placed.items };
  });
  if (!result.isError) logWrite("add_clip", input.projectId, "ok");
  return result;
}

export async function toolUpdateClip(input: { projectId: string; expectedUpdatedAt: string; clipId: string; clip: unknown }): Promise<ToolJson> {
  const result = await withDraft(input.projectId, input.expectedUpdatedAt, (items) => {
    const current = items.find((item) => item.id === input.clipId);
    if (!current) return missing();
    const patch = asItem({ ...current, ...(typeof input.clip === "object" && input.clip ? input.clip : {}), id: input.clipId }, input.clipId);
    if (!patch) return invalid("clip");
    const next = updateItem(items, input.clipId, patch);
    if (!next) return json({ error: "invalid_timeline" }, true);
    return { ok: true, items: next };
  });
  if (!result.isError) logWrite("update_clip", input.projectId, "ok");
  return result;
}

export async function toolMoveClip(input: { projectId: string; expectedUpdatedAt: string; clipId: string; start: number }): Promise<ToolJson> {
  const result = await withDraft(input.projectId, input.expectedUpdatedAt, (items) => {
    const next = moveItem(items, input.clipId, input.start);
    if (!next) return json({ error: "invalid_timeline" }, true);
    return { ok: true, items: next };
  });
  if (!result.isError) logWrite("move_clip", input.projectId, "ok");
  return result;
}

export async function toolRemoveClip(input: { projectId: string; expectedUpdatedAt: string; clipId: string }): Promise<ToolJson> {
  const result = await withDraft(input.projectId, input.expectedUpdatedAt, (items) => {
    if (!items.some((item) => item.id === input.clipId)) return missing();
    return { ok: true, items: removeItem(items, input.clipId) };
  });
  if (!result.isError) logWrite("remove_clip", input.projectId, "ok");
  return result;
}

