// Voix off d'un projet. Partagé entre le serveur et le navigateur : aucun secret ici.
import { appearanceCharacter, type Appearance, type CharacterId } from "./appearance.ts";
import type { Script } from "./script";

/** Début et fin d'une scène dans l'audio, en secondes. */
export interface SceneTiming {
  start: number;
  end: number;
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
  /** Personnage qui parle ; absent sur les voix d'avant Inès : Chris. */
  character?: CharacterId;
  generatedAt: string;
}

export { VOICE_PRICE_PER_1K_USD, estimateVoiceCostUsd } from "./pricing.ts";

/** Séparateur entre deux scènes dans le texte envoyé à la synthèse vocale. */
export const SCENE_SEPARATOR = "\n\n";

/** Texte lu par la voix : le texte parlé des scènes, dans l'ordre. */
export const voiceText = (script: Script) => script.scenes.map((scene) => scene.spokenText).join(SCENE_SEPARATOR);

/** Empreinte FNV-1a 32 bits (pas cryptographique) : suffit pour détecter une modification du texte. */
export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Personnage dont la voix est à utiliser. Aucune tenue choisie : Chris. */
export const voiceCharacter = (appearance: Appearance | null): CharacterId => (appearance ? appearanceCharacter(appearance) : "chris");

/** Vrai si la voix est celle d'un autre personnage que celui du projet. */
export const isVoiceOtherCharacter = (voice: Voice, appearance: Appearance | null) =>
  (voice.character ?? "chris") !== voiceCharacter(appearance);

/** Vrai si la voix est à refaire : le texte parlé ou le personnage a changé. */
export const isVoiceStale = (voice: Voice, script: Script | null, appearance: Appearance | null) =>
  isVoiceTextStale(voice, script) || isVoiceOtherCharacter(voice, appearance);

/** Vrai si la voix ne correspond plus au texte parlé actuel du script. */
export const isVoiceTextStale = (voice: Voice, script: Script | null) => !script || voice.scriptHash !== textHash(voiceText(script));
