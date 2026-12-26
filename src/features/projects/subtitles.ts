// Fichiers de sous-titres (SRT et VTT) tirés de l'alignement de la voix : gratuits, sans nouvel appel à un fournisseur.
// La vidéo montée commence avec la voix : les temps sont donc ceux du MP4 exporté.
import type { Alignment } from "./voice.ts";

export const SUBTITLE_FORMATS = ["srt", "vtt"] as const;
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number];

export const isSubtitleFormat = (value: unknown): value is SubtitleFormat =>
  (SUBTITLE_FORMATS as readonly unknown[]).includes(value);

export const SUBTITLE_CONTENT_TYPES: Record<SubtitleFormat, string> = {
  srt: "application/x-subrip; charset=utf-8",
  vtt: "text/vtt; charset=utf-8",
};

/** Usage courant du sous-titrage : deux lignes de 42 caractères. */
const LINE_MAX = 42;
const CUE_MAX = LINE_MAX * 2;
/** Un sous-titre très court reste lisible, sans jamais empiéter sur le suivant. */
const MIN_SECONDS = 1;

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

interface Word extends SubtitleCue {
  /** Dernier mot d'une scène. */
  last: boolean;
}

/** Relit l'alignement enregistré dans Storage ; null s'il n'a pas la forme attendue. */
export function readAlignment(value: unknown): Alignment | null {
  const data = value as Partial<Alignment> | null;
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = data ?? {};
  if (!Array.isArray(characters) || !Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (characters.length === 0 || characters.length !== starts.length || characters.length !== ends.length) return null;
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends };
}

const hasLetter = (text: string) => /[\p{L}\p{N}]/u.test(text);
const opens = (text: string) => /^[«“(\[—–-]+$/u.test(text);

/** Mots minutés. La ponctuation isolée (« ? », « : », guillemets) reste avec son mot, comme en typographie française. */
function toWords({ characters, character_start_times_seconds: starts, character_end_times_seconds: ends }: Alignment): Word[] {
  const words: Word[] = [];
  let prefix: SubtitleCue | null = null;
  let current: SubtitleCue | null = null;

  const flush = () => {
    if (!current) return;
    const previous = words[words.length - 1];
    if (!hasLetter(current.text) && opens(current.text)) {
      prefix = prefix ? { ...prefix, text: `${prefix.text} ${current.text}`, end: current.end } : current;
    } else if (!hasLetter(current.text) && previous && !previous.last) {
      previous.text += ` ${current.text}`;
      previous.end = current.end;
    } else {
      words.push({
        start: prefix?.start ?? current.start,
        end: current.end,
        text: prefix ? `${prefix.text} ${current.text}` : current.text,
        last: false,
      });
      prefix = null;
    }
    current = null;
  };

  characters.forEach((character, index) => {
    if (/\s/.test(character)) {
      flush();
      const previous = words[words.length - 1];
      if (character === "\n" && previous) previous.last = true;
      return;
    }
    const start = starts[index] ?? 0;
    const end = ends[index] ?? start;
    current = current ? { ...current, end, text: current.text + character } : { start, end, text: character };
  });
  flush();
  return words;
}

const endsSentence = (text: string) => /[.!?…]["»”)\s]*$/u.test(text);
const lengthOf = (words: readonly Word[]) => words.reduce((total, word) => total + word.text.length + 1, -1);

/** Coupe une phrase trop longue en morceaux de taille voisine, pour ne pas laisser un mot seul à la fin. */
function splitSentence(words: Word[]): Word[][] {
  const total = lengthOf(words);
  if (total <= CUE_MAX) return [words];
  const target = total / Math.ceil(total / CUE_MAX);
  const parts: Word[][] = [];
  let part: Word[] = [];
  for (const word of words) {
    if (part.length > 0 && lengthOf([...part, word]) > CUE_MAX) {
      parts.push(part);
      part = [];
    }
    part.push(word);
    if (lengthOf(part) >= target) {
      parts.push(part);
      part = [];
    }
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

/** Deux lignes équilibrées au plus. */
function wrap(text: string): string {
  if (text.length <= LINE_MAX) return text;
  const middle = text.length / 2;
  let cut = -1;
  for (let index = text.indexOf(" "); index >= 0; index = text.indexOf(" ", index + 1)) {
    // Jamais de ligne qui commence par une ponctuation seule.
    if (/^[?!:;»%€]/u.test(text.slice(index + 1))) continue;
    if (cut < 0 || Math.abs(index - middle) < Math.abs(cut - middle)) cut = index;
  }
  return cut < 0 ? text : `${text.slice(0, cut)}\n${text.slice(cut + 1)}`;
}

/** Sous-titres d'une voix : une phrase à la fois, jamais à cheval sur deux scènes. */
export function subtitleCues(alignment: Alignment): SubtitleCue[] {
  const sentences: Word[][] = [];
  let sentence: Word[] = [];
  for (const word of toWords(alignment)) {
    sentence.push(word);
    if (word.last || endsSentence(word.text)) {
      sentences.push(sentence);
      sentence = [];
    }
  }
  if (sentence.length > 0) sentences.push(sentence);

  const cues = sentences.flatMap(splitSentence).map((words) => ({
    start: words[0]!.start,
    end: words[words.length - 1]!.end,
    text: wrap(words.map((word) => word.text).join(" ")),
  }));
  return cues.map((cue, index) => {
    const next = cues[index + 1]?.start ?? Infinity;
    return { ...cue, end: Math.min(Math.max(cue.end, cue.start + MIN_SECONDS), Math.max(next, cue.start)) };
  });
}

function timestamp(seconds: number, separator: "," | "."): string {
  const total = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(Math.floor(total / 3_600_000))}:${pad(Math.floor(total / 60_000) % 60)}:${pad(Math.floor(total / 1000) % 60)}${separator}${pad(total % 1000, 3)}`;
}

/** Contenu du fichier : SRT pour YouTube, LinkedIn et Facebook, VTT pour une page web. */
export function formatSubtitles(cues: readonly SubtitleCue[], format: SubtitleFormat): string {
  const separator = format === "srt" ? "," : ".";
  const escape = (text: string) =>
    format === "vtt" ? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") : text;
  const blocks = cues.map(
    (cue, index) => `${index + 1}\n${timestamp(cue.start, separator)} --> ${timestamp(cue.end, separator)}\n${escape(cue.text)}\n`,
  );
  return `${format === "vtt" ? "WEBVTT\n\n" : ""}${blocks.join("\n")}`;
}
