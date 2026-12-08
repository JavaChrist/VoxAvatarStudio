// Timeline multiséquence (LOT 01B). Lecture et validation seulement : aucune écriture, aucun rendu.
// Un projet sans ces champs reste un montage simple (composition Short).

export const TIMELINE_VERSION = 1;
export const TIMELINE_FPS = 30;
export const TIMELINE_MAX_CLIPS = 30;
export const TIMELINE_MAX_SECONDS = 180;
export const CLIP_VOLUME_MIN = 0;
export const CLIP_VOLUME_MAX = 100;
export const CLIP_VOLUME_DEFAULT = 100;

const MAX_TITLE = 200;
const MAX_NAME = 40;
const MAX_CUE_TEXT = 500;
const MAX_CUES = 200;
const MAX_SPEAKERS = 12;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const STORAGE_PATH = /^projects\/([A-Za-z0-9]{1,64})\/[A-Za-z0-9._/-]{1,200}$/;

export type ClipType = "video" | "image" | "audio" | "title" | "signature";

export interface MediaRef {
  kind: "upload" | "ref";
  projectId: string;
  storagePath: string;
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
  speakers?: TimelineSpeaker[];
  cues?: TimelineCue[];
  waveform?: boolean;
}

export interface Timeline {
  version: 1;
  fps: 30;
  clips: TimelineClip[];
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
  const rawClips = Array.isArray(data.clips) ? data.clips : null;
  if (!rawClips) issues.push("liste de clips manquante");
  else if (rawClips.length === 0) issues.push("aucun clip");
  else if (rawClips.length > TIMELINE_MAX_CLIPS) issues.push("trop de clips");
  const clips = (rawClips ?? []).slice(0, TIMELINE_MAX_CLIPS + 1).map((clip, index) => readClip(clip, issues, index));
  const ids = clips.flatMap((clip) => (clip?.id ? [clip.id] : []));
  if (new Set(ids).size !== ids.length) issues.push("identifiants de clips en double");
  const ready = clips.filter((clip): clip is TimelineClip => clip !== null && clip.id !== "");
  if (timelineFrames(ready) > TIMELINE_MAX_SECONDS * TIMELINE_FPS) issues.push("durée totale au-delà de 180 secondes");
  if (issues.length > 0 || ready.length !== (rawClips?.length ?? 0)) return { status: "invalid", issues };
  return { status: "valid", timeline: { version: 1, fps: 30, clips: ready } };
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
