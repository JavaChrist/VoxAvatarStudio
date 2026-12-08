// Timeline multiséquence (LOT 01B / 01C bis). Lecture et validation seulement : aucune écriture, aucun rendu.
// Un projet sans ces champs reste un montage simple (composition Short).

export const TIMELINE_VERSION = 1;
export const TIMELINE_FPS = 30;
export const TIMELINE_MAX_CLIPS = 30;
export const BACKGROUND_TRACK_MAX_CUES = 30;
export const TIMELINE_MAX_SECONDS = 180;
export const BACKGROUND_TRANSITIONS = ["cut", "fade"] as const;
export type BackgroundTransitionType = (typeof BACKGROUND_TRANSITIONS)[number];
export const CLIP_VOLUME_MIN = 0;
export const CLIP_VOLUME_MAX = 100;
export const CLIP_VOLUME_DEFAULT = 100;
/** Volume de la musique globale absente du document : même valeur que MUSIC_VOLUME_DEFAULT (montage classique). */
export const SOUNDTRACK_VOLUME_DEFAULT = 15;

/** Formats de composition Timeline. Distincts de VIDEO_FORMATS (Kling / Short). */
export const COMPOSITION_FORMATS = ["9:16", "4:5", "1:1", "16:9"] as const;
export type CompositionFormat = (typeof COMPOSITION_FORMATS)[number];
export const COMPOSITION_SIZE: Record<CompositionFormat, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "4:5": { width: 1080, height: 1350 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
};

const MAX_TITLE = 200;
const MAX_NAME = 40;
const MAX_CUE_TEXT = 500;
const MAX_CUES = 200;
const MAX_SPEAKERS = 12;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const STORAGE_PATH = /^projects\/([A-Za-z0-9]{1,64})\/[A-Za-z0-9._/-]{1,200}$/;
const GENERATION = /^\d{1,32}$/;

export function isCompositionFormat(value: unknown): value is CompositionFormat {
  return typeof value === "string" && (COMPOSITION_FORMATS as readonly string[]).includes(value);
}

export type ClipType = "video" | "image" | "audio" | "title" | "signature";

export interface MediaRef {
  kind: "upload" | "ref";
  projectId: string;
  storagePath: string;
  /** Génération GCS au moment de la sélection. Absente : référence historique, pas d'empreinte inventée. */
  generation?: string;
}

/** Musique de la bibliothèque existante, sous tout le montage. N'allonge pas la durée. */
export interface TimelineSoundtrack {
  musicId: string;
  volume: number;
}

/**
 * Fondu au début du cue, depuis le visuel de l'image précédente.
 * Cue en tête de timeline, ou trou sans fond de clip : fondu depuis le vide (plaque vide / alpha).
 * Trou avec `clip.backgroundId` : fondu depuis ce fond. Cue adjacent : fondu depuis le cue précédent.
 * La durée du fondu est bornée par celle du cue.
 */
export interface BackgroundCueTransition {
  type: BackgroundTransitionType;
  durationSeconds?: number;
}

/**
 * Intervalle de la piste de fonds, horloge Timeline (même cadence que clips, voix et sous-titres).
 * Ne découpe pas le média source. backgroundId : bibliothèque existante.
 */
export interface BackgroundCue {
  id: string;
  backgroundId: string;
  start: number;
  durationSeconds: number;
  transition?: BackgroundCueTransition;
}

export interface TimelineCue {
  start: number;
  end: number;
  text: string;
  speakerId: string;
}

export interface TimelineSpeaker {
  id: string;
  name: string;
  color: string;
}

export interface TimelineClip {
  id: string;
  type: ClipType;
  /** Secondes affichées. La durée en images est framesOf(durationSeconds), pas une somme de flottants. */
  durationSeconds: number;
  /** 0 à 100. Absent à la saisie : CLIP_VOLUME_DEFAULT. */
  volume: number;
  trim?: { start: number; end: number };
  media?: MediaRef;
  title?: string;
  signatureId?: string;
  /** Fond de la bibliothèque, propre à cette séquence. Absent : aucun fond imposé. */
  backgroundId?: string;
  speakers?: TimelineSpeaker[];
  cues?: TimelineCue[];
  waveform?: boolean;
}

export interface Timeline {
  version: 1;
  fps: 30;
  clips: TimelineClip[];
  soundtrack?: TimelineSoundtrack;
  compositionFormat?: CompositionFormat;
  /**
   * Piste de fonds indépendante. Absente : fond unique par clip (`backgroundId`) s'il est posé.
   * Un cue qui couvre une image prime sur le fond du clip.
   */
  backgroundTrack?: BackgroundCue[];
  /**
   * Affichage des sous-titres existants (cues, alignement vocal). Même sémantique que `project.showCaptions` :
   * absent = affichés. `false` les masque à la prévisualisation et à l'export, sans effacer les cues.
   */
  showCaptions?: boolean;
}

export type TimelineRead =
  | { status: "absent" }
  | { status: "invalid"; issues: string[] }
  | { status: "valid"; timeline: Timeline };

/** Images à 30 fps. Chaque clip est converti seul : la durée totale est la somme de ces images, sans réarrondir la somme des secondes. */
export function framesOf(seconds: number): number {
  return Math.round(seconds * TIMELINE_FPS);
}

export function timelineFrames(clips: readonly { durationSeconds: number }[]): number {
  return clips.reduce((total, clip) => total + framesOf(clip.durationSeconds), 0);
}

export function backgroundCueSpan(cue: Pick<BackgroundCue, "start" | "durationSeconds">): { start: number; end: number } {
  const start = framesOf(cue.start);
  return { start, end: start + framesOf(cue.durationSeconds) };
}

/** Fond visible à une image globale : piste d'abord, sinon fond du clip qui contient cette image. */
export function backgroundAtFrame(
  timeline: Pick<Timeline, "clips" | "backgroundTrack">,
  frame: number,
): { backgroundId: string; source: "track" | "clip" } | null {
  if (!Number.isInteger(frame) || frame < 0) return null;
  for (const cue of timeline.backgroundTrack ?? []) {
    const span = backgroundCueSpan(cue);
    if (frame >= span.start && frame < span.end) return { backgroundId: cue.backgroundId, source: "track" };
  }
  let cursor = 0;
  for (const clip of timeline.clips) {
    const end = cursor + framesOf(clip.durationSeconds);
    if (frame >= cursor && frame < end) {
      return clip.backgroundId ? { backgroundId: clip.backgroundId, source: "clip" } : null;
    }
    cursor = end;
  }
  return null;
}

export type BackgroundFadeFrom = { kind: "empty" } | { kind: "clip" | "track"; backgroundId: string };

/** Visuel d'entrée d'un fondu : image `start - 1`, ou vide si le cue commence à 0. */
export function backgroundFadeFrom(
  timeline: Pick<Timeline, "clips" | "backgroundTrack">,
  cue: Pick<BackgroundCue, "start" | "durationSeconds">,
): BackgroundFadeFrom {
  const start = backgroundCueSpan(cue).start;
  if (start <= 0) return { kind: "empty" };
  const previous = backgroundAtFrame(timeline, start - 1);
  if (!previous) return { kind: "empty" };
  return { kind: previous.source, backgroundId: previous.backgroundId };
}

/**
 * Une référence pointe vers le fichier d'un projet possédé par l'utilisateur.
 * Si ce fichier est supprimé dans le projet source, le lot qui lira le média (01C ou 01G)
 * devra refuser le rendu avec un diagnostic « média absent ». Il ne recrée pas le fichier et ne réécrit pas la timeline.
 */
export function readMediaRef(value: unknown, issues: string[], label: string): MediaRef | null {
  const data = (typeof value === "object" && value ? value : null) as Record<string, unknown> | null;
  if (!data || (data.kind !== "upload" && data.kind !== "ref")) {
    issues.push(`${label} : média manquant`);
    return null;
  }
  const path = typeof data.storagePath === "string" ? data.storagePath : "";
  const match = STORAGE_PATH.exec(path);
  if (!match || path.includes("..")) {
    issues.push(`${label} : chemin de stockage refusé`);
    return null;
  }
  const projectId = typeof data.projectId === "string" ? data.projectId : "";
  if (projectId !== match[1]) {
    issues.push(`${label} : le chemin n'appartient pas au projet indiqué`);
    return null;
  }
  if (data.generation !== undefined) {
    if (typeof data.generation !== "string" || !GENERATION.test(data.generation)) {
      issues.push(`${label} : empreinte de version refusée`);
      return null;
    }
    return { kind: data.kind, projectId, storagePath: path, generation: data.generation };
  }
  return { kind: data.kind, projectId, storagePath: path };
}

function finiteSeconds(value: unknown, issues: string[], label: string): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    issues.push(`${label} : durée invalide`);
    return null;
  }
  if (framesOf(value) < 1) {
    issues.push(`${label} : durée trop courte pour une image`);
    return null;
  }
  return value;
}

function readTrim(value: unknown, durationSeconds: number, issues: string[], label: string): { start: number; end: number } | undefined {
  if (value === undefined) return undefined;
  const data = (typeof value === "object" && value ? value : null) as Record<string, unknown> | null;
  const start = data && typeof data.start === "number" ? data.start : NaN;
  const end = data && typeof data.end === "number" ? data.end : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) {
    issues.push(`${label} : extrait invalide`);
    return undefined;
  }
  // Comparaison en images : on n'exige pas end - start === durationSeconds au flottant près.
  if (framesOf(end) - framesOf(start) !== framesOf(durationSeconds)) {
    issues.push(`${label} : l'extrait ne couvre pas la durée du clip`);
    return undefined;
  }
  return { start, end };
}

function readSoundtrack(value: unknown, issues: string[]): TimelineSoundtrack | undefined {
  if (value === undefined) return undefined;
  const data = (typeof value === "object" && value && !Array.isArray(value) ? value : null) as Record<string, unknown> | null;
  if (!data) {
    issues.push("musique globale illisible");
    return undefined;
  }
  const musicId = typeof data.musicId === "string" && ID.test(data.musicId) ? data.musicId : "";
  if (!musicId) issues.push("musique globale : identifiant refusé");
  const volume = data.volume === undefined ? SOUNDTRACK_VOLUME_DEFAULT : data.volume;
  if (typeof volume !== "number" || !Number.isInteger(volume) || volume < CLIP_VOLUME_MIN || volume > CLIP_VOLUME_MAX) {
    issues.push("musique globale : volume hors bornes");
  }
  if (!musicId) return undefined;
  return {
    musicId,
    volume:
      typeof volume === "number" && Number.isInteger(volume) && volume >= CLIP_VOLUME_MIN && volume <= CLIP_VOLUME_MAX
        ? volume
        : SOUNDTRACK_VOLUME_DEFAULT,
  };
}

function readTransition(value: unknown, cueDuration: number, issues: string[], label: string): BackgroundCueTransition | undefined {
  if (value === undefined) return undefined;
  const data = (typeof value === "object" && value && !Array.isArray(value) ? value : null) as Record<string, unknown> | null;
  const type = data?.type;
  if (!data || (type !== "cut" && type !== "fade")) {
    issues.push(`${label} : transition refusée`);
    return undefined;
  }
  if (type === "cut") {
    if (data.durationSeconds !== undefined) issues.push(`${label} : une coupe n'a pas de durée`);
    return { type: "cut" };
  }
  const fade = finiteSeconds(data.durationSeconds, issues, `${label} : fondu`);
  if (fade === null) return undefined;
  if (framesOf(fade) > framesOf(cueDuration)) {
    issues.push(`${label} : fondu plus long que le fond`);
    return undefined;
  }
  return { type: "fade", durationSeconds: fade };
}

function readBackgroundTrack(value: unknown, totalFrames: number, issues: string[]): BackgroundCue[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    issues.push("piste de fonds illisible");
    return undefined;
  }
  if (value.length === 0) {
    issues.push("piste de fonds vide");
    return undefined;
  }
  if (value.length > BACKGROUND_TRACK_MAX_CUES) issues.push("trop de fonds");
  const cues: BackgroundCue[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of value.slice(0, BACKGROUND_TRACK_MAX_CUES + 1).entries()) {
    const label = `fond ${index + 1}`;
    const data = (typeof raw === "object" && raw && !Array.isArray(raw) ? raw : null) as Record<string, unknown> | null;
    if (!data) {
      issues.push(`${label} : illisible`);
      continue;
    }
    const id = typeof data.id === "string" && ID.test(data.id) ? data.id : "";
    if (!id) issues.push(`${label} : identifiant refusé`);
    else if (ids.has(id)) issues.push(`${label} : identifiant en double`);
    else ids.add(id);
    const backgroundId = typeof data.backgroundId === "string" && ID.test(data.backgroundId) ? data.backgroundId : "";
    if (!backgroundId) issues.push(`${label} : bibliothèque de fond refusée`);
    const start = typeof data.start === "number" ? data.start : NaN;
    if (!Number.isFinite(start) || start < 0) issues.push(`${label} : début invalide`);
    const durationSeconds = finiteSeconds(data.durationSeconds, issues, label);
    if (!id || !backgroundId || !Number.isFinite(start) || start < 0 || durationSeconds === null) continue;
    const span = backgroundCueSpan({ start, durationSeconds });
    if (span.end > totalFrames) issues.push(`${label} : hors de la timeline`);
    const transition = readTransition(data.transition, durationSeconds, issues, label);
    cues.push({ id, backgroundId, start, durationSeconds, ...(transition ? { transition } : {}) });
  }
  const ordered = [...cues].sort((a, b) => backgroundCueSpan(a).start - backgroundCueSpan(b).start || a.id.localeCompare(b.id));
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = backgroundCueSpan(ordered[index - 1]!);
    const current = backgroundCueSpan(ordered[index]!);
    if (current.start < previous.end) issues.push(`fond ${index + 1} : chevauchement`);
  }
  if (cues.length !== value.length) return undefined;
  return ordered;
}

function readClip(value: unknown, issues: string[], index: number): TimelineClip | null {
  const label = `clip ${index + 1}`;
  const data = (typeof value === "object" && value ? value : null) as Record<string, unknown> | null;
  if (!data) {
    issues.push(`${label} : illisible`);
    return null;
  }
  const id = typeof data.id === "string" && ID.test(data.id) ? data.id : "";
  if (!id) issues.push(`${label} : identifiant refusé`);
  const type = data.type;
  if (type !== "video" && type !== "image" && type !== "audio" && type !== "title" && type !== "signature") {
    issues.push(`${label} : type refusé`);
    return null;
  }
  const durationSeconds = finiteSeconds(data.durationSeconds, issues, label);
  const volume = data.volume === undefined ? CLIP_VOLUME_DEFAULT : data.volume;
  if (typeof volume !== "number" || !Number.isInteger(volume) || volume < CLIP_VOLUME_MIN || volume > CLIP_VOLUME_MAX) {
    issues.push(`${label} : volume hors bornes`);
  }
  if (durationSeconds === null) return null;
  const trim = readTrim(data.trim, durationSeconds, issues, label);
  const clip: TimelineClip = { id, type, durationSeconds, volume: typeof volume === "number" ? volume : CLIP_VOLUME_DEFAULT, ...(trim ? { trim } : {}) };

  if (type === "video" || type === "image" || type === "audio") {
    const media = readMediaRef(data.media, issues, label);
    if (media) clip.media = media;
  }
  if (type === "title") {
    const title = typeof data.title === "string" ? data.title.trim() : "";
    if (!title || title.length > MAX_TITLE) issues.push(`${label} : titre refusé`);
    else clip.title = title;
  }
  if (type === "signature") {
    const signatureId = typeof data.signatureId === "string" && ID.test(data.signatureId) ? data.signatureId : "";
    if (!signatureId) issues.push(`${label} : signature refusée`);
    else clip.signatureId = signatureId;
  }
  if (data.backgroundId !== undefined) {
    if (type === "title" || type === "signature") {
      issues.push(`${label} : fond incompatible`);
    } else {
      const backgroundId = typeof data.backgroundId === "string" && ID.test(data.backgroundId) ? data.backgroundId : "";
      if (!backgroundId) issues.push(`${label} : fond refusé`);
      else clip.backgroundId = backgroundId;
    }
  }
  if (type === "audio") {
    clip.waveform = data.waveform === true;
    const speakers = Array.isArray(data.speakers) ? data.speakers : [];
    if (speakers.length > MAX_SPEAKERS) issues.push(`${label} : trop d'interlocuteurs`);
    const seen = new Set<string>();
    clip.speakers = [];
    for (const speaker of speakers.slice(0, MAX_SPEAKERS + 1)) {
      const row = (typeof speaker === "object" && speaker ? speaker : {}) as Record<string, unknown>;
      const speakerId = typeof row.id === "string" && ID.test(row.id) ? row.id : "";
      const name = typeof row.name === "string" ? row.name.trim() : "";
      const color = typeof row.color === "string" && HEX.test(row.color) ? row.color.toLowerCase() : "";
      if (!speakerId || !name || name.length > MAX_NAME || !color || seen.has(speakerId)) {
        issues.push(`${label} : interlocuteur refusé`);
        continue;
      }
      seen.add(speakerId);
      clip.speakers.push({ id: speakerId, name, color });
    }
    const cues = Array.isArray(data.cues) ? data.cues : [];
    if (cues.length > MAX_CUES) issues.push(`${label} : trop de répliques`);
    clip.cues = [];
    for (const cue of cues.slice(0, MAX_CUES + 1)) {
      const row = (typeof cue === "object" && cue ? cue : {}) as Record<string, unknown>;
      const start = typeof row.start === "number" ? row.start : NaN;
      const end = typeof row.end === "number" ? row.end : NaN;
      const text = typeof row.text === "string" ? row.text.trim() : "";
      const speakerId = typeof row.speakerId === "string" ? row.speakerId : "";
      if (!Number.isFinite(start) || !Number.isFinite(end) || framesOf(end) <= framesOf(start) || framesOf(end) > framesOf(durationSeconds)) {
        issues.push(`${label} : réplique hors du clip`);
        continue;
      }
      if (!text || text.length > MAX_CUE_TEXT || !seen.has(speakerId)) {
        issues.push(`${label} : réplique refusée`);
        continue;
      }
      clip.cues.push({ start, end, text, speakerId });
    }
  }
  return clip;
}

/** Absent : le champ n'est pas dans le document. Invalide : il est présent mais refusé, sans réécriture. */
export function readTimeline(value: unknown): TimelineRead {
  if (value === undefined) return { status: "absent" };
  const issues: string[] = [];
  const data = (typeof value === "object" && value ? value : null) as Record<string, unknown> | null;
  if (!data) return { status: "invalid", issues: ["timeline illisible"] };
  if (data.version !== TIMELINE_VERSION) issues.push("version refusée");
  if (data.fps !== TIMELINE_FPS) issues.push("cadence refusée");
  if (data.compositionFormat !== undefined && !isCompositionFormat(data.compositionFormat)) {
    issues.push("format de composition refusé");
  }
  if (data.showCaptions !== undefined && data.showCaptions !== true && data.showCaptions !== false) {
    issues.push("interrupteur de sous-titres refusé");
  }
  const soundtrack = readSoundtrack(data.soundtrack, issues);
  const rawClips = Array.isArray(data.clips) ? data.clips : null;
  if (!rawClips) issues.push("liste de clips manquante");
  else if (rawClips.length === 0) issues.push("aucun clip");
  else if (rawClips.length > TIMELINE_MAX_CLIPS) issues.push("trop de clips");
  const clips = (rawClips ?? []).slice(0, TIMELINE_MAX_CLIPS + 1).map((clip, index) => readClip(clip, issues, index));
  const ids = clips.flatMap((clip) => (clip?.id ? [clip.id] : []));
  if (new Set(ids).size !== ids.length) issues.push("identifiants de clips en double");
  const ready = clips.filter((clip): clip is TimelineClip => clip !== null && clip.id !== "");
  const totalFrames = timelineFrames(ready);
  if (totalFrames > TIMELINE_MAX_SECONDS * TIMELINE_FPS) issues.push("durée totale au-delà de 180 secondes");
  const backgroundTrack = readBackgroundTrack(data.backgroundTrack, totalFrames, issues);
  if (issues.length > 0 || ready.length !== (rawClips?.length ?? 0)) return { status: "invalid", issues };
  return {
    status: "valid",
    timeline: {
      version: 1,
      fps: 30,
      clips: ready,
      ...(soundtrack ? { soundtrack } : {}),
      ...(isCompositionFormat(data.compositionFormat) ? { compositionFormat: data.compositionFormat } : {}),
      ...(backgroundTrack ? { backgroundTrack } : {}),
      ...(data.showCaptions === true || data.showCaptions === false ? { showCaptions: data.showCaptions } : {}),
    },
  };
}

export interface ProjectMontageFields {
  /** Null : projet actuel. Short reste le montage. */
  kind: "montage" | null;
  timeline: TimelineRead;
}

/** Lecture seule des champs nouveaux. N'écrit rien. */
export function readProjectMontage(data: Record<string, unknown>): ProjectMontageFields {
  const kind = data.kind === "montage" ? "montage" : null;
  const timeline = readTimeline(data.timeline);
  return { kind, timeline };
}

/** Le montage simple (Short) ne démarre pas pour un projet de type montage, timeline valide ou non. */
export function usesClassicShort(fields: ProjectMontageFields): boolean {
  return fields.kind !== "montage";
}

/**
 * Interrupteur d'affichage, pas une source de texte.
 * Absent : identique au montage classique (`showCaptions !== false`).
 * Un `false` sur la timeline l'emporte ; les cues et la voix restent dans le document.
 */
export function timelineShowsCaptions(
  timeline: Pick<Timeline, "showCaptions">,
  projectShowCaptions?: boolean | null,
): boolean {
  if (timeline.showCaptions !== undefined) return timeline.showCaptions === true;
  return projectShowCaptions !== false;
}
