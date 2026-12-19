import "server-only";
import {
  contactSheetUnavailable,
  inspectImageHeader,
  inspectMp4Header,
  MCP_INSPECT_IMAGE_INLINE_MAX_BYTES,
  MCP_INSPECT_PLAYBACK,
  MCP_INSPECT_PROBE_BYTES,
  MCP_INSPECT_URL_TTL_SECONDS,
  transcriptFromAlignment,
  transcriptFromScenes,
} from "@/features/mcp/inspect-media";
import { isStoredId } from "@/features/projects/organization";
import { isValidRenderId, renderContentType, type ProjectRender } from "@/features/projects/render";
import { VIDEO_FORMATS, type Project, type VideoFormat } from "@/features/projects/schema";
import { isCompositionFormat } from "@/features/projects/timeline";
import { probeMediaDurationSeconds } from "@/features/media/probe-duration";
import { parseSceneIndex } from "@/features/projects/inserts";
import { adminBucket } from "./firebase-admin";
import { mcpIdentity } from "./mcp-context";
import { logMcpCall } from "./mcp-log";
import { persistImportDuration } from "./imports";
import { getProject } from "./projects";
import { refreshOwnedRenders } from "./mcp-read";

type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

type ToolJson = { content: ContentPart[]; isError?: boolean };

const json = (value: unknown, images: { data: string; mimeType: string }[] = [], isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }, ...images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType }))],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, [], true);
const missing = () => json({ error: "not_found" }, [], true);

export type InspectKind = "voice" | "avatar" | "insert" | "import" | "export";

function isVideoFormat(value: unknown): value is VideoFormat {
  return typeof value === "string" && (VIDEO_FORMATS as readonly string[]).includes(value);
}

async function ownedProject(projectId: string) {
  if (!isStoredId(projectId)) return null;
  const { uid } = mcpIdentity();
  return getProject(uid, projectId);
}

async function fileMeta(path: string) {
  const file = adminBucket().file(path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [metadata] = await file.getMetadata();
  return {
    file,
    sizeBytes: Number(metadata.size ?? 0),
    contentType: typeof metadata.contentType === "string" ? metadata.contentType : null,
  };
}

async function probeBytes(path: string, sizeBytes: number): Promise<Uint8Array> {
  const end = Math.max(0, Math.min(sizeBytes, MCP_INSPECT_PROBE_BYTES) - 1);
  const [buf] = await adminBucket().file(path).download({ start: 0, end });
  return new Uint8Array(buf);
}

async function signed(path: string, mimeType: string) {
  const expires = Date.now() + MCP_INSPECT_URL_TTL_SECONDS * 1000;
  const [url] = await adminBucket()
    .file(path)
    .getSignedUrl({ version: "v4", action: "read", expires, responseType: mimeType });
  return { url, expiresAt: new Date(expires).toISOString() };
}

function playback() {
  return { ...MCP_INSPECT_PLAYBACK, urlTtlSeconds: MCP_INSPECT_URL_TTL_SECONDS };
}

async function inspectStoredImage(path: string, mimeType: string, sizeBytes: number) {
  const head = await probeBytes(path, sizeBytes);
  const image = inspectImageHeader(head);
  const images: { data: string; mimeType: string }[] = [];
  if (sizeBytes > 0 && sizeBytes <= MCP_INSPECT_IMAGE_INLINE_MAX_BYTES) {
    const [full] = await adminBucket().file(path).download();
    images.push({ data: Buffer.from(full).toString("base64"), mimeType });
  }
  return { image, images };
}

async function inspectStoredVideo(path: string, sizeBytes: number, declaredDuration: number | null) {
  const head = await probeBytes(path, sizeBytes);
  const mp4 = inspectMp4Header(head);
  const durationSeconds = mp4?.durationSeconds ?? declaredDuration;
  return {
    container: path.endsWith(".webm") ? "webm" : "mp4",
    durationSeconds,
    width: mp4?.width ?? null,
    height: mp4?.height ?? null,
    hasAudio: mp4?.hasAudio ?? null,
    hasVideo: mp4?.hasVideo ?? true,
    contactSheet: contactSheetUnavailable(durationSeconds),
  };
}

async function voiceTranscript(project: Project) {
  const voice = project.voice;
  if (!voice) return { scenes: [], words: [], source: "none" as const };
  const scenes = transcriptFromScenes(project.script?.scenes ?? [], voice.scenes);
  let words: ReturnType<typeof transcriptFromAlignment> = [];
  let source: "alignment" | "scenes" | "none" = scenes.length ? "scenes" : "none";
  try {
    const [raw] = await adminBucket().file(voice.alignmentPath).download();
    if (raw.length > 0 && raw.length <= 2 * 1024 * 1024) {
      const parsed = JSON.parse(raw.toString("utf8")) as {
        characters?: unknown;
        character_start_times_seconds?: unknown;
        character_end_times_seconds?: unknown;
      };
      if (
        Array.isArray(parsed.characters) &&
        Array.isArray(parsed.character_start_times_seconds) &&
        Array.isArray(parsed.character_end_times_seconds)
      ) {
        words = transcriptFromAlignment({
          characters: parsed.characters.map(String),
          character_start_times_seconds: parsed.character_start_times_seconds.map(Number),
          character_end_times_seconds: parsed.character_end_times_seconds.map(Number),
        });
        source = "alignment";
      }
    }
  } catch {
    // Alignement absent ou illisible : on garde les scènes déjà stockées.
  }
  return { scenes, words, source };
}

function allRenders(project: Project): ProjectRender[] {
  const library = Array.isArray(project.renderLibrary) ? project.renderLibrary : [];
  const current = Object.values(project.renders ?? {});
  const transparent = Object.values(project.transparentRenders ?? {});
  const ids = new Set(library.map((item) => item.renderId));
  return [...library, ...current.filter((item) => item?.renderId && !ids.has(item.renderId)), ...transparent.filter((item) => item?.renderId && !ids.has(item.renderId))];
}

export async function toolInspectMedia(input: {
  projectId: string;
  kind: InspectKind;
  format?: VideoFormat;
  scene?: number;
  importId?: string;
  renderId?: string;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "inspect_media", { projectId: input.projectId, kind: input.kind });
  let project = await ownedProject(input.projectId);
  if (!project) return missing();
  if (input.kind === "export") project = await refreshOwnedRenders(project);

  if (input.kind === "voice") {
    const voice = project.voice;
    if (!voice?.storagePath) return json({ error: "media_missing", kind: "voice" }, [], true);
    const meta = await fileMeta(voice.storagePath);
    if (!meta) return json({ error: "media_missing", kind: "voice" }, [], true);
    const link = await signed(voice.storagePath, "audio/mpeg");
    const transcript = await voiceTranscript(project);
    return json({
      kind: "voice",
      projectId: project.id,
      mimeType: "audio/mpeg",
      sizeBytes: meta.sizeBytes,
      durationSeconds: voice.durationSeconds,
      hasAudio: true,
      signedUrl: link.url,
      expiresAt: link.expiresAt,
      transcript,
      contactSheet: contactSheetUnavailable(null),
      playback: playback(),
    });
  }

  if (input.kind === "avatar") {
    const format = isVideoFormat(input.format) ? input.format : null;
    const video = format ? project.avatars[format] : Object.values(project.avatars).find((item) => item?.state === "done" && item.storagePath);
    if (!video || video.state !== "done" || !video.storagePath) return json({ error: "media_missing", kind: "avatar" }, [], true);
    const meta = await fileMeta(video.storagePath);
    if (!meta) return json({ error: "media_missing", kind: "avatar" }, [], true);
    const probe = await inspectStoredVideo(video.storagePath, meta.sizeBytes, video.durationSeconds);
    const link = await signed(video.storagePath, "video/mp4");
    return json({
      kind: "avatar",
      projectId: project.id,
      format: video.format,
      mimeType: "video/mp4",
      sizeBytes: meta.sizeBytes,
      signedUrl: link.url,
      expiresAt: link.expiresAt,
      ...probe,
      playback: playback(),
    });
  }

  if (input.kind === "insert") {
    const scene = typeof input.scene === "number" ? input.scene : parseSceneIndex(String(input.scene ?? ""));
    if (scene === null || scene === undefined || Number.isNaN(scene)) return invalid("scene");
    const insert = project.inserts[String(scene)];
    if (!insert?.storagePath) return json({ error: "media_missing", kind: "insert" }, [], true);
    const meta = await fileMeta(insert.storagePath);
    if (!meta) return json({ error: "media_missing", kind: "insert" }, [], true);
    const mimeType = insert.contentType;
    const { image, images } = await inspectStoredImage(insert.storagePath, mimeType, meta.sizeBytes);
    const link = await signed(insert.storagePath, mimeType);
    return json(
      {
        kind: "insert",
        projectId: project.id,
        scene,
        mimeType,
        sizeBytes: meta.sizeBytes,
        width: image?.width ?? null,
        height: image?.height ?? null,
        signedUrl: link.url,
        expiresAt: link.expiresAt,
        inlineImage: images.length > 0,
        playback: playback(),
      },
      images,
    );
  }

  if (input.kind === "import") {
    if (!input.importId || !isStoredId(input.importId)) return invalid("importId");
    const imported = project.imports?.[input.importId];
    if (!imported?.storagePath) return json({ error: "media_missing", kind: "import" }, [], true);
    const meta = await fileMeta(imported.storagePath);
    if (!meta) return json({ error: "media_missing", kind: "import" }, [], true);
    const link = await signed(imported.storagePath, imported.contentType);
    if (imported.kind === "image") {
      const { image, images } = await inspectStoredImage(imported.storagePath, imported.contentType, meta.sizeBytes);
      return json(
        {
          kind: "import",
          projectId: project.id,
          importId: imported.id,
          fileName: imported.fileName,
          mimeType: imported.contentType,
          sizeBytes: meta.sizeBytes,
          width: image?.width ?? null,
          height: image?.height ?? null,
          signedUrl: link.url,
          expiresAt: link.expiresAt,
          inlineImage: images.length > 0,
          playback: playback(),
        },
        images,
      );
    }
    if (imported.kind === "video") {
      const probe = await inspectStoredVideo(imported.storagePath, meta.sizeBytes, imported.durationSeconds);
      if (probe.durationSeconds != null && imported.durationSeconds == null) {
        await persistImportDuration(mcpIdentity().uid, project.id, imported.id, probe.durationSeconds);
      }
      return json({
        kind: "import",
        projectId: project.id,
        importId: imported.id,
        fileName: imported.fileName,
        mimeType: imported.contentType,
        sizeBytes: meta.sizeBytes,
        signedUrl: link.url,
        expiresAt: link.expiresAt,
        ...probe,
        playback: playback(),
      });
    }
    const head = await probeBytes(imported.storagePath, meta.sizeBytes);
    const probed = probeMediaDurationSeconds(head, imported.contentType, meta.sizeBytes);
    const durationSeconds = probed ?? imported.durationSeconds;
    if (probed != null && imported.durationSeconds == null) {
      await persistImportDuration(mcpIdentity().uid, project.id, imported.id, probed);
    }
    return json({
      kind: "import",
      projectId: project.id,
      importId: imported.id,
      fileName: imported.fileName,
      mimeType: imported.contentType,
      sizeBytes: meta.sizeBytes,
      durationSeconds,
      hasAudio: true,
      signedUrl: link.url,
      expiresAt: link.expiresAt,
      contactSheet: contactSheetUnavailable(durationSeconds),
      playback: playback(),
    });
  }

  const renders = allRenders(project);
  const render = input.renderId
    ? renders.find((item) => item.renderId === input.renderId)
    : isCompositionFormat(input.format)
      ? renders.find((item) => item.format === input.format && item.state === "done" && item.storagePath)
      : renders.find((item) => item.state === "done" && item.storagePath);
  if (input.renderId && !isValidRenderId(input.renderId)) return invalid("renderId");
  if (!render || render.state !== "done" || !render.storagePath) return json({ error: "media_missing", kind: "export" }, [], true);
  const meta = await fileMeta(render.storagePath);
  if (!meta) return json({ error: "media_missing", kind: "export" }, [], true);
  const mimeType = renderContentType(render.storagePath);
  const probe = await inspectStoredVideo(render.storagePath, meta.sizeBytes, render.durationSeconds ?? null);
  const link = await signed(render.storagePath, mimeType);
  return json({
    kind: "export",
    projectId: project.id,
    renderId: render.renderId,
    format: render.format,
    mimeType,
    sizeBytes: meta.sizeBytes,
    signedUrl: link.url,
    expiresAt: link.expiresAt,
    ...probe,
    playback: playback(),
  });
}
