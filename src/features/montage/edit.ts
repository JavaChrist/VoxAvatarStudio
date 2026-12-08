// Opérations d'édition Timeline (LOT 01D). Aucun I/O : la persistance passe par l'API projets.
import type { MediaLibraryItem } from "../projects/media.ts";
import {
  CLIP_VOLUME_DEFAULT,
  COMPOSITION_FORMATS,
  SOUNDTRACK_VOLUME_DEFAULT,
  TIMELINE_MAX_CLIPS,
  TIMELINE_MAX_SECONDS,
  TIMELINE_FPS,
  backgroundCueSpan,
  framesOf,
  isCompositionFormat,
  readTimeline,
  timelineFrames,
  type BackgroundCue,
  type BackgroundCueTransition,
  type ClipType,
  type CompositionFormat,
  type MediaRef,
  type Timeline,
  type TimelineClip,
  type TimelineRead,
  type TimelineSoundtrack,
} from "../projects/timeline.ts";

export interface MontageDraft {
  compositionFormat: CompositionFormat;
  clips: TimelineClip[];
  soundtrack?: TimelineSoundtrack;
  backgroundTrack?: BackgroundCue[];
  showCaptions?: boolean;
}

export const DEFAULT_COMPOSITION: CompositionFormat = "9:16";
export const PIXELS_PER_SECOND = 48;

export function newMontageId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function draftFromProject(timeline: TimelineRead, fallback: CompositionFormat = DEFAULT_COMPOSITION): MontageDraft {
  if (timeline.status !== "valid") return { compositionFormat: fallback, clips: [] };
  const stored = timeline.timeline.compositionFormat;
  return {
    compositionFormat: stored && isCompositionFormat(stored) ? stored : fallback,
    clips: timeline.timeline.clips,
    ...(timeline.timeline.soundtrack ? { soundtrack: timeline.timeline.soundtrack } : {}),
    ...(timeline.timeline.backgroundTrack?.length ? { backgroundTrack: timeline.timeline.backgroundTrack } : {}),
    ...(timeline.timeline.showCaptions === true || timeline.timeline.showCaptions === false
      ? { showCaptions: timeline.timeline.showCaptions }
      : {}),
  };
}

export function draftToPayload(draft: MontageDraft): Record<string, unknown> | null {
  if (draft.clips.length === 0) return null;
  return {
    version: 1,
    fps: TIMELINE_FPS,
    compositionFormat: draft.compositionFormat,
    clips: draft.clips,
    ...(draft.soundtrack ? { soundtrack: draft.soundtrack } : {}),
    ...(draft.backgroundTrack && draft.backgroundTrack.length > 0 ? { backgroundTrack: draft.backgroundTrack } : {}),
    ...(draft.showCaptions === true || draft.showCaptions === false ? { showCaptions: draft.showCaptions } : {}),
  };
}

export function readDraft(draft: MontageDraft): TimelineRead {
  const payload = draftToPayload(draft);
  if (!payload) return { status: "absent" };
  return readTimeline(payload);
}

export function totalSeconds(clips: readonly TimelineClip[]): number {
  return timelineFrames(clips) / TIMELINE_FPS;
}

export function clipStarts(clips: readonly TimelineClip[]): { clip: TimelineClip; start: number }[] {
  const rows: { clip: TimelineClip; start: number }[] = [];
  let start = 0;
  for (const clip of clips) {
    rows.push({ clip, start });
    start += clip.durationSeconds;
  }
  return rows;
}

export function canFitClip(clips: readonly TimelineClip[], durationSeconds: number): boolean {
  if (clips.length >= TIMELINE_MAX_CLIPS) return false;
  return timelineFrames(clips) + framesOf(durationSeconds) <= TIMELINE_MAX_SECONDS * TIMELINE_FPS;
}

export function moveClip(clips: readonly TimelineClip[], from: number, to: number): TimelineClip[] {
  if (from < 0 || from >= clips.length || to < 0 || to >= clips.length || from === to) return [...clips];
  const next = [...clips];
  const [clip] = next.splice(from, 1);
  if (!clip) return [...clips];
  next.splice(to, 0, clip);
  return next;
}

export function removeClip(clips: readonly TimelineClip[], id: string): TimelineClip[] {
  return clips.filter((clip) => clip.id !== id);
}

/** Après suppression, les cues de fonds hors durée restent : l'éditeur doit les signaler, pas les effacer. */
export function backgroundCuesPastEnd(draft: MontageDraft): BackgroundCue[] {
  const end = timelineFrames(draft.clips);
  return (draft.backgroundTrack ?? []).filter((cue) => backgroundCueSpan(cue).end > end);
}

export function setClipDuration(clip: TimelineClip, durationSeconds: number): TimelineClip | null {
  if (!Number.isFinite(durationSeconds) || framesOf(durationSeconds) < 1) return null;
  const next = { ...clip, durationSeconds };
  if (clip.trim) {
    const start = clip.trim.start;
    next.trim = { start, end: start + durationSeconds };
  }
  return next;
}

export function setClipTrim(clip: TimelineClip, start: number, end: number): TimelineClip | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
  const durationSeconds = end - start;
  if (framesOf(end) - framesOf(start) !== framesOf(durationSeconds)) return null;
  return { ...clip, durationSeconds, trim: { start, end } };
}

export function clipTypeForItem(item: MediaLibraryItem): ClipType | "soundtrack" | "background" | null {
  if (item.timelineRoles.includes("soundtrack")) return "soundtrack";
  if (item.timelineRoles.includes("sequence_background")) return "background";
  if (item.clipTypes.includes("signature") && item.signatureId) return "signature";
  if (item.clipTypes.includes("video")) return "video";
  if (item.clipTypes.includes("image")) return "image";
  if (item.clipTypes.includes("audio")) return "audio";
  return null;
}

export type LibraryInsert =
  | { action: "clip"; clip: TimelineClip }
  | { action: "soundtrack"; musicId: string }
  | { action: "background"; backgroundId: string }
  | { action: "incompatible" };

export function clipFromLibraryItem(item: MediaLibraryItem, generation?: string): LibraryInsert {
  const role = clipTypeForItem(item);
  if (role === "soundtrack") return { action: "soundtrack", musicId: item.id.replace(/^music:/, "") };
  if (role === "background") return { action: "background", backgroundId: item.id.replace(/^background:/, "") };
  if (role === "signature" && item.signatureId) {
    return {
      action: "clip",
      clip: {
        id: newMontageId("c"),
        type: "signature",
        durationSeconds: 3,
        volume: CLIP_VOLUME_DEFAULT,
        signatureId: item.signatureId,
      },
    };
  }
  if (!item.media || (role !== "video" && role !== "image" && role !== "audio")) return { action: "incompatible" };
  const media: MediaRef =
    generation && item.media.generation === undefined ? { ...item.media, generation } : { ...item.media };
  const durationSeconds = item.durationSeconds && item.durationSeconds > 0 ? item.durationSeconds : role === "image" ? 3 : 5;
  const clip: TimelineClip = {
    id: newMontageId("c"),
    type: role,
    durationSeconds,
    volume: CLIP_VOLUME_DEFAULT,
    media,
  };
  if (role === "audio") {
    clip.speakers = [];
    clip.cues = [];
    clip.waveform = true;
  }
  return { action: "clip", clip };
}

export function titleClip(title: string): TimelineClip {
  return {
    id: newMontageId("c"),
    type: "title",
    durationSeconds: 3,
    volume: CLIP_VOLUME_DEFAULT,
    title: title.trim().slice(0, 200),
  };
}

export function soundtrackOf(musicId: string, volume = SOUNDTRACK_VOLUME_DEFAULT): TimelineSoundtrack {
  return { musicId, volume };
}

export function newBackgroundCue(backgroundId: string, start: number, durationSeconds: number, transition?: BackgroundCueTransition): BackgroundCue {
  return {
    id: newMontageId("bg"),
    backgroundId,
    start,
    durationSeconds,
    ...(transition ? { transition } : {}),
  };
}

export function compositionLabel(format: CompositionFormat): string {
  const size = { "9:16": "1080 × 1920", "4:5": "1080 × 1350", "1:1": "1080 × 1080", "16:9": "1920 × 1080" }[format];
  return `${format} — ${size}`;
}

export const COMPOSITION_CHOICES = COMPOSITION_FORMATS;

export function serializeTimeline(timeline: Timeline): Record<string, unknown> {
  return draftToPayload({
    compositionFormat: timeline.compositionFormat ?? DEFAULT_COMPOSITION,
    clips: timeline.clips,
    soundtrack: timeline.soundtrack,
    backgroundTrack: timeline.backgroundTrack,
    showCaptions: timeline.showCaptions,
  }) as Record<string, unknown>;
}

export function mediaRefKey(ref: Pick<MediaRef, "projectId" | "storagePath">): string {
  return `${ref.projectId}:${ref.storagePath}`;
}

export interface TimelineAssetRefs {
  mediaKeys: string[];
  projectIds: string[];
  musicIds: string[];
  backgroundIds: string[];
  signatureIds: string[];
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Références structurelles d'une Timeline déjà validée. Aucune URL. */
export function collectAssetRefs(timeline: Timeline | null): TimelineAssetRefs {
  if (!timeline) return { mediaKeys: [], projectIds: [], musicIds: [], backgroundIds: [], signatureIds: [] };
  const mediaKeys: string[] = [];
  const projectIds: string[] = [];
  const backgroundIds: string[] = [];
  const signatureIds: string[] = [];
  for (const clip of timeline.clips) {
    if (clip.media) {
      mediaKeys.push(mediaRefKey(clip.media));
      projectIds.push(clip.media.projectId);
    }
    if (clip.backgroundId) backgroundIds.push(clip.backgroundId);
    if (clip.signatureId) signatureIds.push(clip.signatureId);
  }
  for (const cue of timeline.backgroundTrack ?? []) backgroundIds.push(cue.backgroundId);
  return {
    mediaKeys: unique(mediaKeys),
    projectIds: unique(projectIds),
    musicIds: timeline.soundtrack ? [timeline.soundtrack.musicId] : [],
    backgroundIds: unique(backgroundIds),
    signatureIds: unique(signatureIds),
  };
}

/** Références présentes dans la nouvelle Timeline et absentes de celle déjà enregistrée. */
export function newAssetRefs(previous: Timeline | null, next: Timeline): TimelineAssetRefs {
  const before = collectAssetRefs(previous);
  const after = collectAssetRefs(next);
  const minus = (values: string[], known: string[]) => values.filter((value) => !known.includes(value));
  return {
    mediaKeys: minus(after.mediaKeys, before.mediaKeys),
    projectIds: unique(
      after.mediaKeys.filter((key) => !before.mediaKeys.includes(key)).map((key) => key.slice(0, key.indexOf(":"))),
    ),
    musicIds: minus(after.musicIds, before.musicIds),
    backgroundIds: minus(after.backgroundIds, before.backgroundIds),
    signatureIds: minus(after.signatureIds, before.signatureIds),
  };
}

export function hasUnauthorizedNewRefs(
  fresh: TimelineAssetRefs,
  owned: {
    projects: ReadonlySet<string>;
    music: ReadonlySet<string>;
    backgrounds: ReadonlySet<string>;
    signatures: ReadonlySet<string>;
  },
): boolean {
  if (fresh.projectIds.some((id) => !owned.projects.has(id))) return true;
  if (fresh.musicIds.some((id) => !owned.music.has(id))) return true;
  if (fresh.backgroundIds.some((id) => !owned.backgrounds.has(id))) return true;
  if (fresh.signatureIds.some((id) => !owned.signatures.has(id))) return true;
  return false;
}

/** Réglages que le schéma ne peut pas conserver sans clips (timeline absente). */
export function emptySaveLosses(draft: MontageDraft): string[] {
  if (draft.clips.length > 0) return [];
  const losses: string[] = [];
  if (draft.compositionFormat !== DEFAULT_COMPOSITION) losses.push("le format de composition");
  if (draft.soundtrack) losses.push("la musique globale");
  if (draft.showCaptions === true || draft.showCaptions === false) losses.push("le réglage des sous-titres de la Timeline");
  if (draft.backgroundTrack?.length) losses.push("la piste de fonds");
  return losses;
}

export function parseSaveBody(raw: unknown): { ok: true; expectedUpdatedAt: string; payload: Record<string, unknown> | null } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_input" };
  const data = raw as Record<string, unknown>;
  if (typeof data.expectedUpdatedAt !== "string" || data.expectedUpdatedAt.length < 10) return { ok: false, error: "invalid_input" };
  if (data.timeline === null) return { ok: true, expectedUpdatedAt: data.expectedUpdatedAt, payload: null };
  if (!data.timeline || typeof data.timeline !== "object" || Array.isArray(data.timeline)) return { ok: false, error: "invalid_input" };
  const read = readTimeline(data.timeline);
  if (read.status !== "valid") return { ok: false, error: "invalid_timeline" };
  return { ok: true, expectedUpdatedAt: data.expectedUpdatedAt, payload: serializeTimeline(read.timeline) };
}

export function planTimelineSave(
  project: { kind: "montage" | null; updatedAt: string } | null,
  expectedUpdatedAt: string,
  payload: Record<string, unknown> | null,
): { ok: true; action: "delete" | "set"; timeline?: Record<string, unknown> } | { ok: false; error: string; status: number } {
  if (!project) return { ok: false, error: "not_found", status: 404 };
  if (project.kind !== "montage") return { ok: false, error: "not_montage", status: 422 };
  if (project.updatedAt !== expectedUpdatedAt) return { ok: false, error: "conflict", status: 409 };
  if (payload === null) return { ok: true, action: "delete" };
  const read = readTimeline(payload);
  if (read.status !== "valid") return { ok: false, error: "invalid_timeline", status: 400 };
  return { ok: true, action: "set", timeline: serializeTimeline(read.timeline) };
}

export function applyClip(clips: readonly TimelineClip[], clip: TimelineClip): TimelineClip[] | null {
  if (!canFitClip(clips, clip.durationSeconds)) return null;
  const next = [...clips, clip];
  return readDraft({ compositionFormat: DEFAULT_COMPOSITION, clips: next }).status === "invalid" ? null : next;
}

export function updateClip(clips: readonly TimelineClip[], id: string, patch: TimelineClip): TimelineClip[] | null {
  const next = clips.map((clip) => (clip.id === id ? patch : clip));
  if (timelineFrames(next) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) return null;
  return readDraft({ compositionFormat: DEFAULT_COMPOSITION, clips: next }).status === "invalid" ? null : next;
}

export function placeBackgroundCue(
  draft: MontageDraft,
  backgroundId: string,
  start: number,
  durationSeconds: number,
  transition?: BackgroundCueTransition,
): { ok: true; draft: MontageDraft } | { ok: false; error: string } {
  const cue = newBackgroundCue(backgroundId, start, durationSeconds, transition);
  const track = [...(draft.backgroundTrack ?? []), cue];
  const next = { ...draft, backgroundTrack: track };
  const read = readDraft(next);
  if (read.status === "invalid") return { ok: false, error: read.issues[0] ?? "invalid_timeline" };
  if (draft.clips.length === 0) return { ok: false, error: "timeline_empty" };
  return { ok: true, draft: next };
}

/** Correction explicite : recadre ou retire les fonds hors durée. Jamais appelé implicitement. */
export function clampBackgroundTrack(draft: MontageDraft): MontageDraft {
  const end = timelineFrames(draft.clips);
  if (end === 0) return { ...draft, backgroundTrack: undefined };
  const next = (draft.backgroundTrack ?? []).flatMap((cue) => {
    const span = backgroundCueSpan(cue);
    if (span.start >= end) return [];
    if (span.end <= end) return [cue];
    const durationSeconds = (end - span.start) / TIMELINE_FPS;
    if (framesOf(durationSeconds) < 1) return [];
    let transition = cue.transition;
    if (transition?.type === "fade" && transition.durationSeconds && framesOf(transition.durationSeconds) > framesOf(durationSeconds)) {
      transition = { type: "fade", durationSeconds };
    }
    const trimmed: BackgroundCue = { id: cue.id, backgroundId: cue.backgroundId, start: cue.start, durationSeconds };
    if (transition) trimmed.transition = transition;
    return [trimmed];
  });
  return { ...draft, backgroundTrack: next.length > 0 ? next : undefined };
}

export function parseMontageCreate(raw: unknown): { ok: true; topic: string; notes: string } | { ok: false; errors: Record<string, string> } {
  const data = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  const topic = typeof data.topic === "string" ? data.topic.trim().replace(/\s+/g, " ") : "";
  const notes = typeof data.notes === "string" ? data.notes.trim() : "";
  const errors: Record<string, string> = {};
  if (topic.length < 3) errors.topic = "Le sujet doit faire au moins 3 caractères.";
  else if (topic.length > 200) errors.topic = "Le sujet ne doit pas dépasser 200 caractères.";
  if (notes.length > 4000) errors.notes = "Les notes ne doivent pas dépasser 4000 caractères.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, topic, notes };
}
