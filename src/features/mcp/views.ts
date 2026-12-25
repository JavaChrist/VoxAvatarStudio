import { COMPOSITION_FORMATS, usesClassicShort } from "../projects/timeline.ts";
import { VIDEO_FORMATS, type Project } from "../projects/schema.ts";
import { isVoiceStale } from "../projects/voice.ts";
import type { ProjectCard } from "../projects/library.ts";
import type { MediaLibraryItem } from "../projects/media.ts";
import type { Folder } from "../projects/organization.ts";

const looksLikeUrl = (value: string) => /^https?:\/\//i.test(value);

export function stripSignedUrls(value: unknown): unknown {
  if (typeof value === "string") return looksLikeUrl(value) ? undefined : value;
  if (Array.isArray(value)) return value.map(stripSignedUrls);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) => {
        const cleaned = stripSignedUrls(nested);
        return cleaned === undefined ? [] : [[key, cleaned]];
      }),
    );
  }
  return value;
}

export function presentProjectCard(card: ProjectCard) {
  return {
    id: card.id,
    topic: card.topic,
    tone: card.tone,
    duration: card.duration,
    formats: card.formats,
    status: card.status,
    kind: card.kind ?? "short",
    folderId: card.folderId,
    favorite: card.favorite,
    archived: card.archivedAt !== null,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
  };
}

export function filterProjectCards(
  cards: ProjectCard[],
  filter: { folderId?: string | null; favorite?: boolean; archived?: boolean },
): ProjectCard[] {
  return cards.filter((card) => {
    if (filter.folderId !== undefined) {
      if (filter.folderId === null) {
        if (card.folderId !== null) return false;
      } else if (card.folderId !== filter.folderId) return false;
    }
    if (filter.favorite !== undefined && card.favorite !== filter.favorite) return false;
    if (filter.archived !== undefined) {
      const archived = card.archivedAt !== null;
      if (archived !== filter.archived) return false;
    }
    return true;
  });
}

export function presentFolder(folder: Folder) {
  return {
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
}

export function presentMediaItem(item: MediaLibraryItem) {
  return {
    id: item.id,
    category: item.category,
    label: item.label,
    clipTypes: item.clipTypes,
    presence: item.presence,
    sourceProjectId: item.sourceProjectId ?? null,
    archived: item.archived ?? false,
    durationSeconds: item.durationSeconds ?? null,
    media: item.media ?? null,
    signatureId: item.signatureId ?? null,
    unusableReason: item.unusableReason ?? null,
  };
}

export function presentProject(project: Project) {
  return {
    id: project.id,
    topic: project.topic,
    notes: project.notes,
    tone: project.tone,
    duration: project.duration,
    formats: project.formats,
    status: project.status,
    kind: project.kind ?? "short",
    folderId: project.folderId,
    favorite: project.favorite,
    archived: project.archivedAt !== null,
    showTitle: project.showTitle,
    showCaptions: project.showCaptions,
    appearance: project.appearance,
    animationPrompt: project.animationPrompt,
    script: project.script
      ? {
          title: project.script.title,
          model: project.script.model,
          mode: project.script.mode ?? (project.script.model === "manual" ? "manual" : "automatic"),
          sceneCount: project.script.scenes.length,
          targetSeconds: project.script.targetSeconds,
          generatedAt: project.script.generatedAt,
          scenes: project.script.scenes.map((scene) => ({
            spokenText: scene.spokenText,
            visualIntent: scene.visualIntent,
            shot: scene.shot ?? null,
          })),
        }
      : null,
    voice: project.voice
      ? {
          present: true,
          durationSeconds: project.voice.durationSeconds,
          characters: project.voice.characters,
          model: project.voice.model,
          generatedAt: project.voice.generatedAt,
          stale: project.script ? isVoiceStale(project.voice, project.script, project.appearance, project.partner) : false,
        }
      : { present: false },
    avatars: Object.fromEntries(
      Object.entries(project.avatars).map(([format, video]) => [
        format,
        video
          ? {
              format: video.format,
              state: video.state,
              completedAt: video.completedAt,
              hasFile: Boolean(video.storagePath),
              durationSeconds: video.durationSeconds,
            }
          : null,
      ]),
    ),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export function presentExports(project: Project) {
  const library = project.renderLibrary.map((render) => ({
    renderId: render.renderId,
    format: render.format,
    state: render.state,
    hasFile: Boolean(render.storagePath),
    error: render.error ?? null,
    durationSeconds: render.durationSeconds ?? null,
    completedAt: render.completedAt,
    backdrop: render.backdrop ?? null,
    transparent: render.backdrop === "transparent",
  }));
  const transparent = Object.values(project.transparentRenders)
    .filter((render): render is NonNullable<typeof render> => Boolean(render))
    .map((render) => ({
      renderId: render.renderId,
      format: render.format,
      state: render.state,
      hasFile: Boolean(render.storagePath),
      completedAt: render.completedAt,
    }));
  return { library, transparent };
}

export type GenerationStatusKind = "script" | "voice" | "avatar" | "render" | "inserts" | "all";

export function presentGenerationStatus(project: Project, kind: GenerationStatusKind = "all") {
  const script = project.script ? "ready" : "absent";
  const voice = !project.voice ? "absent" : project.script && isVoiceStale(project.voice, project.script, project.appearance, project.partner) ? "stale" : "ready";
  const avatarStates = Object.values(project.avatars).map((video) => video?.state ?? "absent");
  const avatar = avatarStates.some((state) => state === "queued" || state === "running")
    ? "pending"
    : avatarStates.some((state) => state === "failed")
      ? "error"
      : avatarStates.some((state) => state === "done")
        ? "ready"
        : "absent";
  const renderStates = [...project.renderLibrary, ...Object.values(project.transparentRenders)].map((render) => render?.state);
  const render = renderStates.some((state) => state === "queued" || state === "running")
    ? "pending"
    : renderStates.some((state) => state === "failed")
      ? "error"
      : renderStates.some((state) => state === "done")
        ? "ready"
        : "absent";
  const inserts = Object.keys(project.inserts).length > 0 ? "ready" : "absent";
  const holds = Object.values(project.avatars)
    .filter((video): video is NonNullable<typeof video> => Boolean(video?.holdId))
    .map((video) => ({ kind: "avatar" as const, format: video.format, holdId: video.holdId, state: video.state }));
  const all = { script, voice, avatar, render, inserts, holds };
  if (kind === "all") return all;
  if (kind === "inserts") return { inserts, holds };
  return { [kind]: all[kind], holds: kind === "avatar" ? holds : [] };
}

export function presentCapabilities(project: Project) {
  const montage = !usesClassicShort(project);
  return {
    kind: montage ? "montage" : "short",
    usesClassicShort: !montage,
    klingFormats: [...VIDEO_FORMATS],
    compositionFormats: montage ? [...COMPOSITION_FORMATS] : [...VIDEO_FORMATS],
    showTitle: project.showTitle,
    showCaptions: project.showCaptions,
    captionsReserve: true,
    hasScript: Boolean(project.script),
    scriptModes: ["automatic", "adaptation", "manual"],
    manualScriptTool: "update_script",
    estimateTools: ["estimate_operation_cost", "estimate_project_cost"],
    hasVoice: Boolean(project.voice),
    hasTimeline: project.timeline.status === "valid",
    timelineStatus: project.timeline.status,
  };
}
