// Opérations d'édition Timeline v2 (LOT 01D). Aucun I/O : la persistance passe par l'API projets.
import type { MediaLibraryItem } from "../projects/media.ts";
import {
  CLIP_VOLUME_DEFAULT,
  COMPOSITION_FORMATS,
  DEFAULT_TITLE_STYLE,
  SOUNDTRACK_VOLUME_DEFAULT,
  TIMELINE_FPS,
  TIMELINE_MAX_ITEMS,
  TIMELINE_MAX_ITEMS_PER_TRACK,
  TIMELINE_MAX_SECONDS,
  TIMELINE_V2,
  compositionFrames,
  framesOf,
  isCompositionFormat,
  isTimelineV1,
  itemSpan,
  readTimeline,
  toTimelineV2,
  trackForClipType,
  type BackgroundCueTransition,
  type ClipType,
  type CompositionFormat,
  type MediaRef,
  type Timeline,
  type TimelineCue,
  type TimelineItem,
  type TimelineRead,
  type TimelineSoundtrack,
  type TrackId,
} from "../projects/timeline.ts";
import { SIGNATURE_SECONDS } from "../signatures/schema.ts";
import { clipExceedsSource, clipSecondsWithinSource, isUsableDuration, snapTimelineSeconds } from "./media-duration.ts";

export interface MontageDraft {
  compositionFormat: CompositionFormat;
  items: TimelineItem[];
  soundtrack?: TimelineSoundtrack;
  showCaptions?: boolean;
}

export const DEFAULT_COMPOSITION: CompositionFormat = "16:9";
export const PIXELS_PER_SECOND = 48;

export const TRACK_GUIDE: { id: TrackId; label: string; hint: string }[] = [
  { id: "video", label: "Vidéos et séquences", hint: "Dépose une vidéo. Elles ne se chevauchent pas." },
  { id: "image", label: "Images superposées", hint: "Une image peut accompagner une vidéo sans la couper." },
  { id: "background", label: "Fonds", hint: "Décors, images ou couleur. Les trous restent vides." },
  { id: "audio", label: "Audios et voix", hint: "Positionne un dialogue n'importe où sur la durée." },
  { id: "music", label: "Musiques", hint: "Début, fin, extrait et volume du bloc. Rien ne joue hors de cet intervalle." },
  { id: "overlay", label: "Titres et signatures", hint: "Textes et signatures par-dessus l'image." },
  { id: "captions", label: "Sous-titres", hint: "Répliques et alignement vocal. Les masquer ne les efface pas. Les incrustés dans une vidéo restent dans l'image." },
];

export function newMontageId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function emptyTimelineV2(compositionFormat: CompositionFormat = DEFAULT_COMPOSITION): Record<string, unknown> {
  return { version: TIMELINE_V2, fps: TIMELINE_FPS, items: [], compositionFormat, showCaptions: true };
}

export function draftFromProject(timeline: TimelineRead, fallback: CompositionFormat = DEFAULT_COMPOSITION): MontageDraft {
  if (timeline.status !== "valid") return { compositionFormat: fallback, items: [] };
  const v2 = toTimelineV2(timeline.timeline);
  const stored = v2.compositionFormat;
  return {
    compositionFormat: stored && isCompositionFormat(stored) ? stored : fallback,
    items: v2.items,
    ...(v2.soundtrack ? { soundtrack: v2.soundtrack } : {}),
    ...(v2.showCaptions === true || v2.showCaptions === false ? { showCaptions: v2.showCaptions } : {}),
  };
}

/**
 * Refus de relecture d'une Timeline enregistrée, ou null si elle est absente ou lisible.
 * L'éditeur s'ouvre alors vide : enregistrer remplacerait la Timeline stockée, il faut prévenir.
 */
export function unreadableTimeline(timeline: TimelineRead): string[] | null {
  return timeline.status === "invalid" ? timeline.issues : null;
}

export function draftToPayload(draft: MontageDraft): Record<string, unknown> {
  return {
    version: TIMELINE_V2,
    fps: TIMELINE_FPS,
    compositionFormat: draft.compositionFormat,
    items: draft.items,
    ...(draft.soundtrack ? { soundtrack: draft.soundtrack } : {}),
    ...(draft.showCaptions === true || draft.showCaptions === false ? { showCaptions: draft.showCaptions } : {}),
  };
}

export function readDraft(draft: MontageDraft): TimelineRead {
  return readTimeline(draftToPayload(draft));
}

export function totalSeconds(items: readonly TimelineItem[]): number {
  return compositionFrames(items) / TIMELINE_FPS;
}

export function itemsOnTrack(items: readonly TimelineItem[], track: TrackId): TimelineItem[] {
  return items.filter((item) => item.track === track);
}

export function hasEditableCaptions(items: readonly TimelineItem[]): boolean {
  return items.some((item) => item.type === "audio" && (item.cues?.length ?? 0) > 0);
}

export function hasBakedCaptionVideo(items: readonly TimelineItem[]): boolean {
  return items.some((item) => {
    if (item.type !== "video" || !item.media) return false;
    const path = item.media.storagePath;
    return path.includes("/avatar-") || path.includes("/renders/") || /\/render-/.test(path);
  });
}

function splitCues(cues: readonly TimelineCue[] | undefined, leftDuration: number): { left: TimelineCue[]; right: TimelineCue[] } {
  const left: TimelineCue[] = [];
  const right: TimelineCue[] = [];
  for (const cue of cues ?? []) {
    if (cue.start < leftDuration && cue.end > 0) {
      const end = Math.min(cue.end, leftDuration);
      if (end > cue.start) left.push({ ...cue, end });
    }
    if (cue.end > leftDuration) {
      const start = Math.max(0, cue.start - leftDuration);
      const end = cue.end - leftDuration;
      if (end > start) right.push({ ...cue, start, end });
    }
  }
  return { left, right };
}

export function derivedCaptions(items: readonly TimelineItem[]): TimelineItem[] {
  const rows: TimelineItem[] = [];
  for (const item of items) {
    if (item.type !== "audio" || !item.cues?.length) continue;
    for (const [index, cue] of item.cues.entries()) {
      rows.push({
        id: `${item.id}-cap${index}`,
        track: "captions",
        type: "title",
        start: item.start + cue.start,
        durationSeconds: Math.max(cue.end - cue.start, 1 / TIMELINE_FPS),
        volume: 0,
        title: cue.text,
      });
    }
  }
  return rows;
}

export function canFitItem(items: readonly TimelineItem[], item: TimelineItem): boolean {
  return diagnosePlace(items, item) === null;
}

export type PlaceIssueCode =
  | "overlap"
  | "item_limit"
  | "track_limit"
  | "duration_limit"
  | "invalid_position"
  | "invalid_duration"
  | "invalid_trim"
  | "incompatible"
  | "invalid_timeline";

export interface PlaceIssue {
  code: PlaceIssueCode;
  title: string;
  body: string;
}

export function nextVideoStart(items: readonly TimelineItem[]): number {
  const videos = itemsOnTrack(items, "video");
  if (videos.length === 0) return 0;
  return Math.max(...videos.map((item) => itemSpan(item).end)) / TIMELINE_FPS;
}

function issueFromRead(issues: string[]): PlaceIssue {
  const text = issues.join(" ");
  if (issues.some((row) => row.includes("chevauchement"))) {
    return { code: "overlap", title: "Chevauchement", body: "Deux éléments de cette piste se recouvrent. Décale l'un d'eux." };
  }
  if (issues.some((row) => row.includes("durée totale"))) {
    return {
      code: "duration_limit",
      title: "Durée trop longue",
      body: "Posé en entier, ce média ferait dépasser 180 secondes. Rien n'a été raccourci. Décale, retire un autre élément, ou choisis ensuite un extrait plus court.",
    };
  }
  if (issues.some((row) => row.includes("trop d'éléments"))) {
    return { code: "item_limit", title: "Trop d'éléments", body: "80 éléments au maximum, 30 par piste." };
  }
  if (issues.some((row) => row.includes("début"))) {
    return { code: "invalid_position", title: "Position invalide", body: "Le début doit être une position positive sur la Timeline." };
  }
  if (issues.some((row) => row.includes("durée"))) {
    return { code: "invalid_duration", title: "Durée invalide", body: "La durée doit couvrir au moins une image à 30 fps." };
  }
  if (issues.some((row) => row.includes("extrait") || row.includes("réplique") || row.includes("trim"))) {
    return { code: "invalid_trim", title: "Extrait source invalide", body: "L'extrait dépasse le média source ou n'est pas calé sur une image." };
  }
  if (issues.some((row) => row.includes("incompatible") || row.includes("type refusé") || row.includes("piste"))) {
    return { code: "incompatible", title: "Média incompatible", body: "Ce fichier ne correspond pas à cette piste." };
  }
  return { code: "invalid_timeline", title: "Timeline invalide", body: text || "Cet élément ne peut pas être placé." };
}

export function diagnosePlace(items: readonly TimelineItem[], item: TimelineItem): PlaceIssue | null {
  if (!Number.isFinite(item.start) || item.start < 0) {
    return { code: "invalid_position", title: "Position invalide", body: "Le début doit être une position positive sur la Timeline." };
  }
  if (!Number.isFinite(item.durationSeconds) || framesOf(item.durationSeconds) < 1) {
    return { code: "invalid_duration", title: "Durée invalide", body: "La durée doit couvrir au moins une image à 30 fps." };
  }
  if (item.sourceSeconds && clipExceedsSource(item.durationSeconds, item.sourceSeconds)) {
    return { code: "invalid_trim", title: "Extrait source invalide", body: "L'extrait est plus long que le média source." };
  }
  if (item.trim && item.sourceSeconds && clipExceedsSource(item.trim.end, item.sourceSeconds)) {
    return { code: "invalid_trim", title: "Extrait source invalide", body: "L'extrait dépasse le média source ou n'est pas calé sur une image." };
  }
  if (items.length >= TIMELINE_MAX_ITEMS) {
    return { code: "item_limit", title: "Trop d'éléments", body: "80 éléments au maximum sur un montage." };
  }
  if (itemsOnTrack(items, item.track).length >= TIMELINE_MAX_ITEMS_PER_TRACK) {
    return { code: "track_limit", title: "Piste saturée", body: "30 éléments au maximum sur une piste." };
  }
  const next = [...items, item];
  if (compositionFrames(next) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) {
    return {
      code: "duration_limit",
      title: "Durée trop longue",
      body: "Posé en entier, ce média ferait dépasser 180 secondes. Rien n'a été raccourci. Décale, retire un autre élément, ou choisis ensuite un extrait plus court.",
    };
  }
  if (overlapsForbidden(next, item.track)) {
    const label = item.track === "video" ? "vidéo" : "de fonds";
    return { code: "overlap", title: "Chevauchement", body: `Cette position est occupée sur la piste ${label}.` };
  }
  const read = readDraft({ compositionFormat: DEFAULT_COMPOSITION, items: next });
  if (read.status === "invalid") return issueFromRead(read.issues);
  return null;
}

export function applyItemDiagnosed(
  items: readonly TimelineItem[],
  item: TimelineItem,
): { ok: true; items: TimelineItem[] } | { ok: false; issue: PlaceIssue } {
  const issue = diagnosePlace(items, item);
  if (issue) return { ok: false, issue };
  return { ok: true, items: [...items, item] };
}

function overlapsForbidden(items: readonly TimelineItem[], track: TrackId): boolean {
  if (track !== "video" && track !== "background") return false;
  const ordered = itemsOnTrack(items, track)
    .slice()
    .sort((a, b) => itemSpan(a).start - itemSpan(b).start || a.id.localeCompare(b.id));
  for (let index = 1; index < ordered.length; index += 1) {
    if (itemSpan(ordered[index]!).start < itemSpan(ordered[index - 1]!).end) return true;
  }
  return false;
}

export function snapStart(seconds: number): number {
  return Math.max(0, framesOf(seconds) / TIMELINE_FPS);
}

export function moveItem(items: readonly TimelineItem[], id: string, start: number): TimelineItem[] | null {
  const next = items.map((item) => (item.id === id ? { ...item, start: snapStart(start) } : item));
  const moved = next.find((item) => item.id === id);
  if (!moved) return null;
  if (compositionFrames(next) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) return null;
  if (overlapsForbidden(next, moved.track)) return null;
  return readDraft({ compositionFormat: DEFAULT_COMPOSITION, items: next }).status === "invalid" ? null : next;
}

export function resizeItem(items: readonly TimelineItem[], id: string, start: number, durationSeconds: number): TimelineItem[] | null {
  const current = items.find((item) => item.id === id);
  if (!current) return null;
  const duration = durationSeconds;
  if (!Number.isFinite(duration) || framesOf(duration) < 1) return null;
  const patched: TimelineItem = { ...current, start: snapStart(start), durationSeconds: duration };
  if (current.trim) {
    const trimStart = current.trim.start + (patched.start - current.start);
    patched.trim = { start: current.trim.start, end: current.trim.start + duration };
    if (current.type === "video" || current.type === "audio") {
      patched.trim = { start: current.trim.start, end: current.trim.start + duration };
    }
    void trimStart;
  }
  if (current.sourceSeconds && clipExceedsSource(duration, current.sourceSeconds)) return null;
  if (patched.trim && current.sourceSeconds && clipExceedsSource(patched.trim.end, current.sourceSeconds)) return null;
  const next = items.map((item) => (item.id === id ? patched : item));
  if (compositionFrames(next) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) return null;
  if (overlapsForbidden(next, patched.track)) return null;
  return readDraft({ compositionFormat: DEFAULT_COMPOSITION, items: next }).status === "invalid" ? null : next;
}

export function removeItem(items: readonly TimelineItem[], id: string): TimelineItem[] {
  return items.filter((item) => item.id !== id);
}

export function duplicateItem(items: readonly TimelineItem[], id: string): TimelineItem[] | null {
  const current = items.find((item) => item.id === id);
  if (!current) return null;
  const copy: TimelineItem = { ...current, id: newMontageId("c") };
  if (current.track === "video" || current.track === "background") {
    copy.start = itemSpan(current).end / TIMELINE_FPS;
  }
  return applyItem(items, copy);
}

export function splitItem(items: readonly TimelineItem[], id: string, atSeconds: number): TimelineItem[] | null {
  const current = items.find((item) => item.id === id);
  if (!current) return null;
  const at = framesOf(atSeconds);
  const span = itemSpan(current);
  if (at <= span.start || at >= span.end) return null;
  const leftDuration = (at - span.start) / TIMELINE_FPS;
  const rightDuration = (span.end - at) / TIMELINE_FPS;
  if (framesOf(leftDuration) < 1 || framesOf(rightDuration) < 1) return null;
  const cues = splitCues(current.cues, leftDuration);
  const left: TimelineItem = { ...current, durationSeconds: leftDuration, cues: cues.left };
  if (current.trim) left.trim = { start: current.trim.start, end: current.trim.start + leftDuration };
  const right: TimelineItem = {
    ...current,
    id: newMontageId("c"),
    start: at / TIMELINE_FPS,
    durationSeconds: rightDuration,
    cues: cues.right,
  };
  if (current.trim) right.trim = { start: current.trim.start + leftDuration, end: current.trim.end };
  const without = items.filter((item) => item.id !== id);
  return applyItem([...without, left], right);
}

export function setItemDuration(item: TimelineItem, durationSeconds: number): TimelineItem | null {
  if (!Number.isFinite(durationSeconds) || framesOf(durationSeconds) < 1) return null;
  const clipped = item.sourceSeconds
    ? clipSecondsWithinSource(Math.min(durationSeconds, item.sourceSeconds))
    : snapTimelineSeconds(durationSeconds);
  if (clipped == null || framesOf(clipped) < 1) return null;
  if (item.sourceSeconds && clipExceedsSource(clipped, item.sourceSeconds)) return null;
  const next = { ...item, durationSeconds: clipped };
  if (item.trim) {
    next.trim = { start: item.trim.start, end: item.trim.start + clipped };
    if (item.sourceSeconds && clipExceedsSource(next.trim.end, item.sourceSeconds)) return null;
  }
  return next;
}

export function setItemTrim(item: TimelineItem, start: number, end: number): TimelineItem | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
  const startSeconds = snapStart(start);
  let endSeconds = snapTimelineSeconds(end);
  if (item.sourceSeconds) {
    const max = clipSecondsWithinSource(item.sourceSeconds);
    if (max == null) return null;
    if (endSeconds > max) endSeconds = max;
  }
  const durationSeconds = endSeconds - startSeconds;
  if (framesOf(endSeconds) - framesOf(startSeconds) !== framesOf(durationSeconds)) return null;
  if (framesOf(durationSeconds) < 1) return null;
  if (item.sourceSeconds && clipExceedsSource(endSeconds, item.sourceSeconds)) return null;
  return { ...item, durationSeconds, trim: { start: startSeconds, end: endSeconds } };
}

/** Nouveau début d'extrait. S'il dépasse la fin actuelle, l'extrait se décale en gardant sa durée, dans la limite du média. */
export function setItemTrimStart(item: TimelineItem, start: number): TimelineItem | null {
  const from = item.trim?.start ?? 0;
  const end = item.trim?.end ?? item.durationSeconds;
  return setItemTrim(item, start, start < end ? end : start + (end - from));
}

export function clipTypeForItem(item: MediaLibraryItem): ClipType | "soundtrack" | "background" | "music" | null {
  if (item.unusableReason) return null;
  if (item.timelineRoles.includes("soundtrack")) return "soundtrack";
  if (item.timelineRoles.includes("sequence_background")) return "background";
  if (item.clipTypes.includes("signature") && item.signatureId) return "signature";
  if (item.category === "import" && item.clipTypes.includes("video")) return "video";
  if (item.clipTypes.includes("video")) return "video";
  if (item.clipTypes.includes("image")) return "image";
  if (item.clipTypes.includes("audio")) return "audio";
  return null;
}

export function trackForLibraryRole(role: Exclude<ReturnType<typeof clipTypeForItem>, null>): TrackId | "soundtrack" {
  if (role === "soundtrack") return "soundtrack";
  if (role === "background") return "background";
  if (role === "music") return "music";
  return trackForClipType(role);
}

export type LibraryInsert =
  | { action: "item"; item: TimelineItem }
  | { action: "soundtrack"; musicId: string }
  | { action: "background"; backgroundId: string }
  | { action: "incompatible" };

export function musicItem(musicId: string, start: number, durationSeconds: number, volume = SOUNDTRACK_VOLUME_DEFAULT): TimelineItem {
  const clipped = clipSecondsWithinSource(durationSeconds) ?? snapTimelineSeconds(Math.max(1 / TIMELINE_FPS, durationSeconds));
  return {
    id: newMontageId("m"),
    track: "music",
    type: "music",
    start: snapStart(start),
    durationSeconds: clipped,
    volume,
    musicId,
    sourceSeconds: durationSeconds,
    trim: { start: 0, end: clipped },
  };
}

export function itemFromLibraryItem(item: MediaLibraryItem, start: number, generation?: string, measuredSeconds?: number): LibraryInsert {
  const role = clipTypeForItem(item);
  if (role === "soundtrack") {
    const durationSeconds = isUsableDuration(measuredSeconds) ? measuredSeconds : item.durationSeconds;
    if (!isUsableDuration(durationSeconds)) return { action: "incompatible" };
    return { action: "item", item: musicItem(item.id.replace(/^music:/, ""), start, durationSeconds) };
  }
  if (role === "background") return { action: "background", backgroundId: item.id.replace(/^background:/, "") };
  if (role === "signature" && item.signatureId) {
    return {
      action: "item",
      item: {
        id: newMontageId("c"),
        track: "overlay",
        type: "signature",
        start: snapStart(start),
        durationSeconds: SIGNATURE_SECONDS,
        volume: CLIP_VOLUME_DEFAULT,
        signatureId: item.signatureId,
      },
    };
  }
  if (!item.media || (role !== "video" && role !== "image" && role !== "audio")) return { action: "incompatible" };
  const media: MediaRef =
    generation && item.media.generation === undefined ? { ...item.media, generation } : { ...item.media };
  const rawDuration = isUsableDuration(measuredSeconds) ? measuredSeconds : item.durationSeconds;
  const durationSeconds =
    role === "image"
      ? isUsableDuration(rawDuration)
        ? (clipSecondsWithinSource(rawDuration) ?? snapTimelineSeconds(rawDuration))
        : 3
      : isUsableDuration(rawDuration)
        ? clipSecondsWithinSource(rawDuration)
        : null;
  if (durationSeconds == null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return { action: "incompatible" };
  const next: TimelineItem = {
    id: newMontageId("c"),
    track: trackForClipType(role),
    type: role,
    start: snapStart(start),
    durationSeconds,
    volume: CLIP_VOLUME_DEFAULT,
    media,
    sourceSeconds: isUsableDuration(rawDuration) ? rawDuration : durationSeconds,
    trim: role === "image" ? undefined : { start: 0, end: durationSeconds },
  };
  if (role === "audio") {
    next.waveform = true;
    if (item.captionCues?.length) {
      next.speakers = [{ id: "voix", name: "Voix", color: "#ff7a1a" }];
      next.cues = item.captionCues.flatMap((cue) => {
        const end = Math.min(cue.end, durationSeconds);
        if (!(end > cue.start) || framesOf(end) > framesOf(durationSeconds)) return [];
        return [{ ...cue, end, speakerId: "voix" as const }];
      });
    } else {
      next.speakers = [];
      next.cues = [];
    }
  }
  return { action: "item", item: next };
}

/** @deprecated alias tests 01D séquentiel : un clip devient un élément à la fin de sa piste. */
export function clipFromLibraryItem(item: MediaLibraryItem, generation?: string): LibraryInsert {
  return itemFromLibraryItem(item, 0, generation);
}

export function titleItem(title: string, start = 0): TimelineItem {
  return {
    id: newMontageId("c"),
    track: "overlay",
    type: "title",
    start: snapStart(start),
    durationSeconds: 3,
    volume: CLIP_VOLUME_DEFAULT,
    title: title.trim().slice(0, 200),
    titleStyle: DEFAULT_TITLE_STYLE,
  };
}

export function titleClip(title: string) {
  return titleItem(title, 0);
}

export function soundtrackOf(musicId: string, volume = SOUNDTRACK_VOLUME_DEFAULT): TimelineSoundtrack {
  return { musicId, volume };
}

export function solidBackgroundItem(color: string, start: number, durationSeconds: number, transition?: BackgroundCueTransition): TimelineItem {
  return {
    id: newMontageId("bg"),
    track: "background",
    type: "background",
    start: snapStart(start),
    durationSeconds,
    volume: CLIP_VOLUME_DEFAULT,
    solidColor: color.toLowerCase(),
    ...(transition ? { transition } : {}),
  };
}

export function newBackgroundItem(
  backgroundId: string,
  start: number,
  durationSeconds: number,
  transition?: BackgroundCueTransition,
  media?: MediaRef,
): TimelineItem {
  return {
    id: newMontageId("bg"),
    track: "background",
    type: "background",
    start: snapStart(start),
    durationSeconds,
    volume: CLIP_VOLUME_DEFAULT,
    ...(media ? { media } : { backgroundId }),
    ...(transition ? { transition } : {}),
  };
}

export function compositionLabel(format: CompositionFormat): string {
  const size = { "9:16": "1080 × 1920", "4:5": "1080 × 1350", "1:1": "1080 × 1080", "16:9": "1920 × 1080" }[format];
  return `${format} — ${size}`;
}

export const COMPOSITION_CHOICES = COMPOSITION_FORMATS;

export function serializeTimeline(timeline: Timeline): Record<string, unknown> {
  if (isTimelineV1(timeline)) {
    return {
      version: 1,
      fps: TIMELINE_FPS,
      clips: timeline.clips,
      ...(timeline.soundtrack ? { soundtrack: timeline.soundtrack } : {}),
      ...(timeline.compositionFormat ? { compositionFormat: timeline.compositionFormat } : {}),
      ...(timeline.backgroundTrack?.length ? { backgroundTrack: timeline.backgroundTrack } : {}),
      ...(timeline.showCaptions === true || timeline.showCaptions === false ? { showCaptions: timeline.showCaptions } : {}),
    };
  }
  return draftToPayload({
    compositionFormat: timeline.compositionFormat ?? DEFAULT_COMPOSITION,
    items: timeline.items,
    soundtrack: timeline.soundtrack,
    showCaptions: timeline.showCaptions,
  });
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

function collectFromItems(items: readonly TimelineItem[], soundtrack?: TimelineSoundtrack): TimelineAssetRefs {
  const mediaKeys: string[] = [];
  const projectIds: string[] = [];
  const backgroundIds: string[] = [];
  const signatureIds: string[] = [];
  const musicIds: string[] = soundtrack ? [soundtrack.musicId] : [];
  for (const item of items) {
    if (item.media) {
      mediaKeys.push(mediaRefKey(item.media));
      projectIds.push(item.media.projectId);
    }
    if (item.backgroundId && !item.solidColor) backgroundIds.push(item.backgroundId);
    if (item.signatureId) signatureIds.push(item.signatureId);
    if (item.musicId) musicIds.push(item.musicId);
  }
  return {
    mediaKeys: unique(mediaKeys),
    projectIds: unique(projectIds),
    musicIds: unique(musicIds),
    backgroundIds: unique(backgroundIds),
    signatureIds: unique(signatureIds),
  };
}

/** Références structurelles d'une Timeline déjà validée. Aucune URL. */
export function collectAssetRefs(timeline: Timeline | null): TimelineAssetRefs {
  if (!timeline) return { mediaKeys: [], projectIds: [], musicIds: [], backgroundIds: [], signatureIds: [] };
  return collectFromItems(toTimelineV2(timeline).items, timeline.soundtrack);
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
    declaredMedia: ReadonlySet<string>;
    music: ReadonlySet<string>;
    backgrounds: ReadonlySet<string>;
    signatures: ReadonlySet<string>;
  },
): boolean {
  if (fresh.mediaKeys.some((key) => !owned.declaredMedia.has(key))) return true;
  if (fresh.musicIds.some((id) => !owned.music.has(id))) return true;
  if (fresh.backgroundIds.some((id) => !owned.backgrounds.has(id))) return true;
  if (fresh.signatureIds.some((id) => !owned.signatures.has(id))) return true;
  return false;
}

export function splitMediaKey(key: string): { projectId: string; storagePath: string } | null {
  const sep = key.indexOf(":");
  if (sep <= 0 || sep === key.length - 1) return null;
  return { projectId: key.slice(0, sep), storagePath: key.slice(sep + 1) };
}

export function emptySaveLosses(draft: MontageDraft): string[] {
  void draft;
  return [];
}

/**
 * Contrôle de conflit d'un enregistrement de Timeline.
 * - expectedTimelineAt absent : contrôle historique sur updatedAt (outils MCP).
 * - expectedTimelineAt présent (chaîne ou null) : seule une autre écriture de la Timeline est un conflit,
 *   pas un export, une voix ou une tenue.
 * - force : l'utilisateur a choisi d'écraser la version enregistrée.
 */
export type TimelineGuard = { expectedTimelineAt?: string | null; force?: boolean };

export function parseSaveBody(
  raw: unknown,
): { ok: true; expectedUpdatedAt: string; payload: Record<string, unknown> | null; guard: TimelineGuard } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_input" };
  const data = raw as Record<string, unknown>;
  if (typeof data.expectedUpdatedAt !== "string" || data.expectedUpdatedAt.length < 10) return { ok: false, error: "invalid_input" };
  const guard: TimelineGuard = {};
  if ("expectedTimelineAt" in data) {
    const at = data.expectedTimelineAt;
    if (at !== null && (typeof at !== "string" || at.length < 10)) return { ok: false, error: "invalid_input" };
    guard.expectedTimelineAt = at;
  }
  if (data.force === true) guard.force = true;
  if (data.timeline === null) return { ok: true, expectedUpdatedAt: data.expectedUpdatedAt, payload: null, guard };
  if (!data.timeline || typeof data.timeline !== "object" || Array.isArray(data.timeline)) return { ok: false, error: "invalid_input" };
  const read = readTimeline(data.timeline);
  if (read.status !== "valid") return { ok: false, error: "invalid_timeline" };
  return { ok: true, expectedUpdatedAt: data.expectedUpdatedAt, payload: serializeTimeline(read.timeline), guard };
}

export function isTimelineConflict(
  project: { updatedAt: string; timelineUpdatedAt?: string | null },
  expectedUpdatedAt: string,
  guard: TimelineGuard = {},
): boolean {
  if (guard.force) return false;
  if (guard.expectedTimelineAt !== undefined) return (project.timelineUpdatedAt ?? null) !== guard.expectedTimelineAt;
  return project.updatedAt !== expectedUpdatedAt;
}

export function planTimelineSave(
  project: { kind: "montage" | null; updatedAt: string; timelineUpdatedAt?: string | null } | null,
  expectedUpdatedAt: string,
  payload: Record<string, unknown> | null,
  guard: TimelineGuard = {},
): { ok: true; action: "delete" | "set"; timeline?: Record<string, unknown> } | { ok: false; error: string; status: number } {
  if (!project) return { ok: false, error: "not_found", status: 404 };
  if (project.kind !== "montage") return { ok: false, error: "not_montage", status: 422 };
  if (isTimelineConflict(project, expectedUpdatedAt, guard)) return { ok: false, error: "conflict", status: 409 };
  if (payload === null) return { ok: true, action: "delete" };
  const read = readTimeline(payload);
  if (read.status !== "valid") return { ok: false, error: "invalid_timeline", status: 400 };
  return { ok: true, action: "set", timeline: serializeTimeline(read.timeline) };
}

export function applyItem(items: readonly TimelineItem[], item: TimelineItem): TimelineItem[] | null {
  const result = applyItemDiagnosed(items, item);
  return result.ok ? result.items : null;
}

export function applyClip(items: readonly TimelineItem[], item: TimelineItem): TimelineItem[] | null {
  return applyItem(items, item);
}

export function updateItem(items: readonly TimelineItem[], id: string, patch: TimelineItem): TimelineItem[] | null {
  const next = items.map((item) => (item.id === id ? patch : item));
  if (compositionFrames(next) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) return null;
  if (overlapsForbidden(next, patch.track)) return null;
  return readDraft({ compositionFormat: DEFAULT_COMPOSITION, items: next }).status === "invalid" ? null : next;
}

export function updateClip(items: readonly TimelineItem[], id: string, patch: TimelineItem): TimelineItem[] | null {
  return updateItem(items, id, patch);
}

export function placeBackgroundCue(
  draft: MontageDraft,
  backgroundId: string,
  start: number,
  durationSeconds: number,
  transition?: BackgroundCueTransition,
): { ok: true; draft: MontageDraft } | { ok: false; error: string } {
  const item = newBackgroundItem(backgroundId, start, durationSeconds, transition);
  const items = applyItem(draft.items, item);
  if (!items) return { ok: false, error: "invalid_timeline" };
  return { ok: true, draft: { ...draft, items } };
}

export function parseMontageCreate(
  raw: unknown,
): { ok: true; topic: string; notes: string; compositionFormat: CompositionFormat } | { ok: false; errors: Record<string, string> } {
  const data = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  const topic = typeof data.topic === "string" ? data.topic.trim().replace(/\s+/g, " ") : "";
  const notes = typeof data.notes === "string" ? data.notes.trim() : "";
  const errors: Record<string, string> = {};
  if (topic.length < 3) errors.topic = "Le titre doit faire au moins 3 caractères.";
  else if (topic.length > 200) errors.topic = "Le titre ne doit pas dépasser 200 caractères.";
  if (notes.length > 4000) errors.notes = "Les notes ne doivent pas dépasser 4000 caractères.";
  const compositionFormat = data.compositionFormat === undefined ? DEFAULT_COMPOSITION : data.compositionFormat;
  if (!isCompositionFormat(compositionFormat)) {
    errors.compositionFormat = "Choisis un format vidéo.";
    return { ok: false, errors };
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, topic, notes, compositionFormat };
}

export function nudgeVideoOrder(items: readonly TimelineItem[], id: string, direction: -1 | 1): TimelineItem[] | null {
  const videos = itemsOnTrack(items, "video").slice().sort((a, b) => itemSpan(a).start - itemSpan(b).start);
  const index = videos.findIndex((item) => item.id === id);
  const swap = index + direction;
  if (index < 0 || swap < 0 || swap >= videos.length) return null;
  const a = videos[index]!;
  const b = videos[swap]!;
  const next = items.map((item) => {
    if (item.id === a.id) return { ...item, start: b.start };
    if (item.id === b.id) return { ...item, start: a.start };
    return item;
  });
  return overlapsForbidden(next, "video") ? null : next;
}
