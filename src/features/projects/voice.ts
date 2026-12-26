// Voix off d'un projet. Partagé entre le serveur et le navigateur : aucun secret ici.
import { appearanceCharacter, type Appearance, type CharacterId } from "./appearance.ts";
import { isUnison, sceneSpeaker, type SceneSpeaker, type Script } from "./script.ts";

/** Début et fin d'une scène dans l'audio, en secondes. */
export interface SceneTiming {
  start: number;
  end: number;
  /** Personnage qui lit la scène ; absent sur les voix d'avant le duo. */
  character?: CharacterId;
  /** MP3 de cette seule scène, gardé pour l'avatar : un clip par réplique. Absent sur les voix d'avant le duo. */
  storagePath?: string;
  /** Second personnage quand la scène est dite à deux voix ; absent sinon. */
  unisonCharacter?: CharacterId;
  /** MP3 du second personnage sur une scène dite à deux voix : posé en parallèle au montage, et dit son clip. */
  unisonStoragePath?: string;
}

/** Alignement caractère par caractère renvoyé par la synthèse vocale. */
export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

/** Métadonnées de la voix enregistrées sur le projet. Le MP3 et l'alignement restent privés dans Storage. */
export interface Voice {
  /** Chemin du MP3 dans le bucket ; servi au navigateur uniquement par URL signée temporaire. */
  storagePath: string;
  /** Alignement caractère par caractère (JSON), utile plus tard pour les sous-titres. */
  alignmentPath: string;
  durationSeconds: number;
  /** Caractères envoyés à ElevenLabs : c'est l'unité facturée. */
  characters: number;
  model: string;
  scenes: SceneTiming[];
  /** Empreinte du texte parlé au moment de la génération : si le script change, la voix est périmée. */
  scriptHash: string;
  /** Personnage principal ; absent sur les voix d'avant Inès : Chris. */
  character?: CharacterId;
  generatedAt: string;
}

export { VOICE_PRICE_PER_1K_USD, estimateVoiceCostUsd } from "./pricing.ts";

/** Séparateur entre deux scènes dans le texte lu par la voix. */
export const SCENE_SEPARATOR = "\n\n";

/** Texte lu par la voix : le texte parlé des scènes, dans l'ordre. */
export const voiceText = (script: Pick<Script, "scenes">) => script.scenes.map((scene) => scene.spokenText).join(SCENE_SEPARATOR);

/**
 * Personnages attendus scène par scène : le second quand la scène lui donne la parole, sinon le principal.
 * Une scène dite à deux voix porte ici le principal ; le second vient de voiceUnisonCast.
 */
export function voiceCast(script: Script, appearance: Appearance | null, partner: Appearance | null = null): CharacterId[] {
  const main = voiceCharacter(appearance);
  const second = partner ? appearanceCharacter(partner) : null;
  return script.scenes.map((scene) => (second && sceneSpeaker(scene) === "partner" ? second : main));
}

/**
 * Caractères facturés par ElevenLabs : le texte lu, plus une seconde fois celui des scènes dites à deux voix,
 * synthétisées une fois par personnage. Sans second personnage, personne ne parle à deux voix : c'est le texte lu.
 */
export const voiceBilledCharacters = (script: Pick<Script, "scenes">, partner: Appearance | null = null) =>
  voiceText(script).length +
  voiceUnisonCast(script, partner).reduce(
    (total, character, index) => total + (character ? script.scenes[index]!.spokenText.length : 0),
    0,
  );

/** Second personnage attendu scène par scène, seulement sur les scènes dites à deux voix. */
export function voiceUnisonCast(script: Pick<Script, "scenes">, partner: Appearance | null = null): (CharacterId | null)[] {
  const second = partner ? appearanceCharacter(partner) : null;
  return script.scenes.map((scene) => (second && isUnison(scene) ? second : null));
}

/** Marque du locuteur dans la signature : une réplique échangée ou mise à deux voix périme la voix. */
const SPEAKER_MARKS: Record<SceneSpeaker, string> = { main: "", partner: "\u0001", both: "\u0002" };

/**
 * Texte signé par scriptHash : le texte parlé, marqué du locuteur.
 * Échanger deux répliques entre les personnages périme la voix ; sur un projet solo la signature est le texte lu.
 */
export const voiceSignature = (script: Script) =>
  script.scenes.map((scene) => `${SPEAKER_MARKS[sceneSpeaker(scene)]}${scene.spokenText}`).join(SCENE_SEPARATOR);

/** Empreinte FNV-1a 32 bits (pas cryptographique) : suffit pour détecter une modification du texte. */
export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/**
 * Recolle les alignements des scènes en un seul : chacun est décalé de la durée exacte des MP3 qui le précèdent.
 * Le séparateur de scènes est réinséré à la jonction, de durée nulle, pour que les sous-titres changent de page.
 */
export function joinSceneVoices(parts: { alignment: Alignment; seconds: number }[]): {
  alignment: Alignment;
  scenes: SceneTiming[];
  durationSeconds: number;
} {
  const characters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const scenes: SceneTiming[] = [];
  let offset = 0;

  parts.forEach((part, index) => {
    if (index > 0) {
      for (const separator of SCENE_SEPARATOR) {
        characters.push(separator);
        starts.push(round(offset));
        ends.push(round(offset));
      }
    }
    part.alignment.characters.forEach((character, i) => {
      characters.push(character);
      starts.push(round(offset + (part.alignment.character_start_times_seconds[i] ?? 0)));
      ends.push(round(offset + (part.alignment.character_end_times_seconds[i] ?? 0)));
    });
    scenes.push({ start: round(offset), end: round(offset + part.seconds) });
    offset += part.seconds;
  });

  return {
    alignment: { characters, character_start_times_seconds: starts, character_end_times_seconds: ends },
    scenes,
    durationSeconds: round(offset),
  };
}

/** Personnage dont la voix est à utiliser. Aucune tenue choisie : Chris. */
export const voiceCharacter = (appearance: Appearance | null): CharacterId => (appearance ? appearanceCharacter(appearance) : "chris");

/** Personnage qui lit cette scène dans la voix enregistrée ; les voix d'avant le duo n'en ont qu'un. */
export const voiceSceneCharacter = (voice: Voice, index: number): CharacterId =>
  voice.scenes?.[index]?.character ?? voice.character ?? "chris";

/** Second personnage qui dit cette scène dans la voix enregistrée, null si elle n'est pas dite à deux voix. */
export const voiceSceneUnisonCharacter = (voice: Voice, index: number): CharacterId | null =>
  voice.scenes?.[index]?.unisonCharacter ?? null;

/**
 * Personnages qui disent cette scène dans la voix enregistrée : deux sur une scène dite à deux voix,
 * le principal d'abord.
 */
export function voiceSceneCharacters(voice: Voice, index: number): CharacterId[] {
  const unison = voiceSceneUnisonCharacter(voice, index);
  return unison ? [voiceSceneCharacter(voice, index), unison] : [voiceSceneCharacter(voice, index)];
}

/** Vrai si la voix n'est plus celle des personnages du projet, scène par scène. */
export function isVoiceOtherCharacter(
  voice: Voice,
  script: Script | null,
  appearance: Appearance | null,
  partner: Appearance | null = null,
): boolean {
  if (!script) return (voice.character ?? "chris") !== voiceCharacter(appearance);
  return (
    voiceCast(script, appearance, partner).some((character, index) => character !== voiceSceneCharacter(voice, index)) ||
    voiceUnisonCast(script, partner).some((character, index) => character !== voiceSceneUnisonCharacter(voice, index))
  );
}

/** Vrai si la voix est à refaire : le texte parlé, le locuteur ou le personnage a changé. */
export const isVoiceStale = (voice: Voice, script: Script | null, appearance: Appearance | null, partner: Appearance | null = null) =>
  isVoiceTextStale(voice, script) || isVoiceOtherCharacter(voice, script, appearance, partner);

/** Vrai si la voix ne correspond plus au texte parlé actuel du script. */
export const isVoiceTextStale = (voice: Voice, script: Script | null) => !script || voice.scriptHash !== textHash(voiceSignature(script));
