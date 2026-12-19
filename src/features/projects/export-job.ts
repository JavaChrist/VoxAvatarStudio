import {
  COMPOSITION_FORMATS,
  TIMELINE_FPS,
  TIMELINE_MAX_SECONDS,
  compositionFrames,
  isCompositionFormat,
  toTimelineV2,
  type CompositionFormat,
  type TimelineItem,
  type TimelineRead,
  type ClipLayout,
  type TitleStyle,
} from "./timeline.ts";

export const MONTAGE_JOB_VERSION = 2;
export const MONTAGE_MAX_ASSETS = 80;
export const ASSET_EXTENSIONS = ["mp4", "webm", "png", "jpg", "jpeg", "webp", "mp3", "m4a", "wav", "json"] as const;
export type AssetExtension = (typeof ASSET_EXTENSIONS)[number];

export function needsAvatarChroma(storagePath: string): boolean {
  return storagePath.includes("/avatar-") && storagePath.endsWith(".mp4");
}

export function voiceAlignmentPath(storagePath: string): string | null {
  if (!storagePath.endsWith("/voice.mp3")) return null;
  return storagePath.replace(/voice\.mp3$/, "voice-alignment.json");
}

export function extensionOf(storagePath: string): AssetExtension | null {
  const match = /\.([a-z0-9]+)$/i.exec(storagePath);
  const ext = match?.[1]?.toLowerCase() ?? "";
  return (ASSET_EXTENSIONS as readonly string[]).includes(ext) ? (ext as AssetExtension) : null;
}

export function montageDurationSeconds(items: readonly Pick<TimelineItem, "start" | "durationSeconds">[]): number {
  return compositionFrames(items) / TIMELINE_FPS;
}

export function isMontageOutputFormat(value: unknown): value is CompositionFormat {
  return isCompositionFormat(value);
}

export type MontageExportError = "timeline_invalid" | "empty_timeline" | "too_long" | "format_invalid";

export function montageExportIssue(read: TimelineRead, format: unknown): MontageExportError | null {
  if (!isCompositionFormat(format) || !(COMPOSITION_FORMATS as readonly string[]).includes(format)) return "format_invalid";
  if (read.status !== "valid") return "timeline_invalid";
  const items = toTimelineV2(read.timeline).items;
  const seconds = montageDurationSeconds(items);
  if (!(seconds > 0)) return "empty_timeline";
  if (seconds > TIMELINE_MAX_SECONDS) return "too_long";
  return null;
}

export type MontageJobCue = { start: number; end: number; text: string };

export type MontageJobItem = {
  id: string;
  type: TimelineItem["type"];
  track: TimelineItem["track"];
  start: number;
  durationSeconds: number;
  volume: number;
  trimStart: number;
  assetIndex: number | null;
  chroma: boolean;
  showCaptions?: boolean;
  alignmentAssetIndex?: number | null;
  layout?: ClipLayout;
  title?: string;
  titleStyle?: TitleStyle;
  solidColor?: string;
  waveform?: boolean;
  cues?: MontageJobCue[];
  fadeIn?: number;
  /** Clip audio tiré d'un projet (sa voix) : identifiant de ce projet. */
  voiceOf?: string;
  /** Vidéo avatar d'un projet, voix incluse : identifiant de ce projet. Coupée là où sa voix joue en clip séparé. */
  bakedVoiceOf?: string;
  signature?: {
    displayName: string;
    tagline: string;
    website: string;
    handle: string;
    qrUrl: string;
    logoAssetIndex: number | null;
  } | null;
};

export function jobItemFromTimeline(item: TimelineItem, assetIndex: number | null, chroma: boolean): MontageJobItem {
  const next: MontageJobItem = {
    id: item.id,
    type: item.type,
    track: item.track,
    start: item.start,
    durationSeconds: item.durationSeconds,
    volume: item.volume,
    trimStart: item.trim?.start ?? 0,
    assetIndex,
    chroma,
  };
  if (item.showCaptions === false) next.showCaptions = false;
  if (item.layout) next.layout = item.layout;
  if (item.title) next.title = item.title;
  if (item.titleStyle) next.titleStyle = item.titleStyle;
  if (item.solidColor) next.solidColor = item.solidColor;
  if (item.waveform) next.waveform = true;
  if (item.cues?.length) next.cues = item.cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }));
  if (item.transition?.type === "fade") next.fadeIn = item.transition.durationSeconds ?? 0.4;
  const projectId = item.media?.projectId;
  if (projectId && item.type === "audio") next.voiceOf = projectId;
  if (projectId && item.type === "video" && item.media?.storagePath.includes("/avatar-")) next.bakedVoiceOf = projectId;
  return next;
}
