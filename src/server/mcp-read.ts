import "server-only";
import { DEFAULT_APPEARANCE, OUTFITS, POSES } from "@/features/projects/appearance";
import { paginate } from "@/features/mcp/pagination";
import {
  filterProjectCards,
  presentCapabilities,
  presentExports,
  presentFolder,
  presentGenerationStatus,
  presentMediaItem,
  presentProject,
  presentProjectCard,
  stripSignedUrls,
} from "@/features/mcp/views";
import { isStoredId } from "@/features/projects/organization";
import { listMediaForUser } from "./media";
import { listFolders } from "./folders";
import { needsRenderRefresh } from "@/features/projects/render";
import { getProject, listProjectCards, saveRender } from "./projects";
import { mcpExecuteRegistrationAllowed } from "@/features/mcp/scopes";
import { logMcpCall } from "./mcp-log";
import { mcpIdentity } from "./mcp-context";
import { hasEnv } from "./env";
import { refreshRender } from "./render";
import { withRenderLock } from "./script-lock";
import type { Project } from "@/features/projects/schema";

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, true);
const missing = () => json({ error: "not_found" }, true);

async function ownedProject(projectId: string) {
  if (!isStoredId(projectId)) return null;
  const { uid } = mcpIdentity();
  return getProject(uid, projectId);
}

export async function refreshOwnedRenders(project: Project): Promise<Project> {
  if (!hasEnv("GITHUB_RENDER_TOKEN") || !project.renderLibrary.some(needsRenderRefresh)) return project;
  let next = project;
  await withRenderLock(project.id, async () => {
    for (const render of next.renderLibrary) {
      const updated = await refreshRender(next.id, render);
      if (updated) next = await saveRender(next.id, updated);
    }
  });
  return next;
}

export async function toolListProjects(input: {
  folderId?: string | null;
  favorite?: boolean;
  archived?: boolean;
  limit?: number;
  cursor?: string;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "list_projects");
  if (input.folderId !== undefined && input.folderId !== null && !isStoredId(input.folderId)) return invalid("folderId");
  const cards = filterProjectCards(await listProjectCards(identity.uid), {
    folderId: input.folderId,
    favorite: input.favorite,
    archived: input.archived,
  });
  const page = paginate(cards.map(presentProjectCard), input.limit, input.cursor);
  if ("error" in page) return invalid("pagination");
  return json(page);
}

export async function toolGetProject(input: { projectId: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_project", { projectId: input.projectId });
  const project = await ownedProject(input.projectId);
  if (!project) return missing();
  return json(presentProject(project));
}

export async function toolListFolders(input: { limit?: number; cursor?: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "list_folders");
  const folders = (await listFolders(identity.uid)).map(presentFolder);
  const page = paginate(folders, input.limit, input.cursor);
  if ("error" in page) return invalid("pagination");
  return json(page);
}

export async function toolListMedia(input: { projectId?: string; limit?: number; cursor?: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "list_media", { projectId: input.projectId ?? null });
  if (input.projectId !== undefined && !isStoredId(input.projectId)) return invalid("projectId");
  const listed = await listMediaForUser({ uid: identity.uid, email: identity.email }, input.projectId ?? null);
  if (listed.status !== 200 || !listed.body || typeof listed.body !== "object") {
    if (listed.status === 404) return missing();
    return json({ error: "server_error" }, true);
  }
  const body = listed.body as { items?: unknown };
  const items = Array.isArray(body.items) ? body.items.map((item) => presentMediaItem(item as never)) : [];
  const page = paginate(items, input.limit, input.cursor);
  if ("error" in page) return invalid("pagination");
  return json(page);
}

export async function toolGetTimeline(input: { projectId: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_timeline", { projectId: input.projectId });
  const project = await ownedProject(input.projectId);
  if (!project) return missing();
  const read = project.timeline;
  return json(
    stripSignedUrls({
      status: read.status,
      timeline: read.status === "valid" ? read.timeline : null,
      issues: read.status === "invalid" ? read.issues : undefined,
    }),
  );
}

export async function toolListExports(input: { projectId: string; limit?: number; cursor?: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "list_exports", { projectId: input.projectId });
  let project = await ownedProject(input.projectId);
  if (!project) return missing();
  project = await refreshOwnedRenders(project);
  const presented = presentExports(project);
  const page = paginate(presented.library, input.limit, input.cursor);
  if ("error" in page) return invalid("pagination");
  return json({ ...page, transparent: presented.transparent });
}

export async function toolGetGenerationStatus(input: {
  projectId: string;
  kind?: "script" | "voice" | "avatar" | "render" | "inserts" | "all";
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_generation_status", { projectId: input.projectId });
  let project = await ownedProject(input.projectId);
  if (!project) return missing();
  if ((input.kind ?? "all") === "all" || input.kind === "render") {
    project = await refreshOwnedRenders(project);
  }
  return json(presentGenerationStatus(project, input.kind ?? "all"));
}

export async function toolGetProjectCapabilities(input: { projectId: string }): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "get_project_capabilities", { projectId: input.projectId });
  const project = await ownedProject(input.projectId);
  if (!project) return missing();
  return json({ ...presentCapabilities(project), executeRegistered: mcpExecuteRegistrationAllowed() });
}

export async function toolListOutfits(): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "list_outfits");
  return json({
    default: DEFAULT_APPEARANCE,
    poses: POSES,
    outfits: OUTFITS.map((outfit) => ({ id: outfit.id, character: outfit.character, name: outfit.name, poses: Object.keys(outfit.poses) })),
  });
}
