import "server-only";
import type { CharacterId } from "@/features/projects/appearance";
import type { Project } from "@/features/projects/schema";
import {
  joinSceneVoices,
  textHash,
  voiceCast,
  voiceCharacter,
  voiceSignature,
  voiceBilledCharacters,
  voiceUnisonCast,
  type Alignment,
  type Voice,
} from "@/features/projects/voice";
import { readAlignment, subtitleCues, type SubtitleCue } from "@/features/projects/subtitles";
import { adminBucket } from "./firebase-admin";
import { joinMp3, padMp3, readMp3 } from "./mp3";
import { elevenLabsFetch, resolveVoiceId } from "./providers/elevenlabs";

// Synthèse de la voix off avec ElevenLabs (text-to-speech with timestamps), puis stockage privé dans Firebase Storage.
// Doc : elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps

export const VOICE_MODEL = "eleven_v4";
const OUTPUT_FORMAT = "mp3_44100_128";

/** Garde-fou de coût : un script de 90 s fait environ 1 400 caractères. */
export const MAX_VOICE_CHARACTERS = 5000;

/** Erreur métier : `code` est renvoyé au navigateur, jamais le détail du fournisseur. */
export class VoiceGenerationError extends Error {
  constructor(
    readonly code: "script_missing" | "text_too_long" | "provider_busy" | "provider_error" | "voice_invalid",
    detail: string,
  ) {
    super(detail);
  }
}

/** Statut HTTP renvoyé pour chaque erreur métier. */
export const VOICE_ERROR_STATUS: Record<VoiceGenerationError["code"], number> = {
  script_missing: 409,
  text_too_long: 422,
  provider_busy: 503,
  provider_error: 502,
  voice_invalid: 502,
};

interface TimestampsResponse {
  audio_base64?: unknown;
  alignment?: Alignment | null;
}

const isAlignment = (value: unknown): value is Alignment => {
  const a = value as Partial<Alignment> | null;
  return (
    !!a &&
    Array.isArray(a.characters) &&
    Array.isArray(a.character_start_times_seconds) &&
    Array.isArray(a.character_end_times_seconds) &&
    a.characters.length > 0 &&
    a.characters.length === a.character_start_times_seconds.length &&
    a.characters.length === a.character_end_times_seconds.length
  );
};

/**
 * Un appel facturé à ElevenLabs pour une seule scène ; renvoie son MP3 et son alignement.
 * Les scènes voisines ne sont ni lues ni facturées : elles donnent à celle-ci l'intonation de son voisinage.
 */
async function requestSpeech(
  text: string,
  character: CharacterId,
  context: { previous?: string; next?: string },
): Promise<{ audio: Buffer; alignment: Alignment }> {
  let response: Response;
  try {
    const voice = await resolveVoiceId(character);
    response = await elevenLabsFetch(`/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=${OUTPUT_FORMAT}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        text,
        model_id: VOICE_MODEL,
        language_code: "fr",
        ...(context.previous ? { previous_text: context.previous } : {}),
        ...(context.next ? { next_text: context.next } : {}),
        voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, speed: 1, use_speaker_boost: true },
      }),
      // Pas de nouvel essai automatique : chaque appel est facturé.
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "délai dépassé" : "réseau";
    throw new VoiceGenerationError("provider_error", `ElevenLabs ${reason}`);
  }

  if (!response.ok) {
    // Le corps d'erreur peut citer le texte ou l'identifiant de voix : on ne garde que le statut.
    await response.body?.cancel();
    if (response.status === 429) throw new VoiceGenerationError("provider_busy", "ElevenLabs 429");
    throw new VoiceGenerationError("provider_error", `ElevenLabs ${response.status}`);
  }

  let data: TimestampsResponse;
  try {
    data = (await response.json()) as TimestampsResponse;
  } catch {
    throw new VoiceGenerationError("voice_invalid", "JSON illisible");
  }
  if (typeof data.audio_base64 !== "string" || !data.audio_base64) {
    throw new VoiceGenerationError("voice_invalid", "audio absent");
  }
  if (!isAlignment(data.alignment)) throw new VoiceGenerationError("voice_invalid", "alignement absent");
  const audio = Buffer.from(data.audio_base64, "base64");
  if (audio.length === 0) throw new VoiceGenerationError("voice_invalid", "audio vide");
  return { audio, alignment: data.alignment };
}

/** MP3 d'une scène seule, garde pour l'avatar : un clip par réplique. */
export const voiceScenePath = (projectId: string, index: number) =>
  `projects/${projectId}/voice-scene-${String(index + 1).padStart(2, "0")}.mp3`;

/** MP3 du second personnage sur une scène dite à deux voix : sa propre piste, et son propre clip. */
export const voiceUnisonScenePath = (projectId: string, index: number) =>
  `projects/${projectId}/voice-scene-${String(index + 1).padStart(2, "0")}-duo.mp3`;

/** Durée de validité d'un lien d'écoute. */
export const VOICE_URL_TTL_SECONDS = 15 * 60;

/**
 * Lien de lecture temporaire (URL signée V4, signée localement avec la clé du compte de service, gratuit).
 * Le propriétaire du projet doit avoir été vérifié par getProject.
 */
export async function voiceUrl(voice: Voice): Promise<{ url: string; expiresAt: string }> {
  const expires = Date.now() + VOICE_URL_TTL_SECONDS * 1000;
  const [url] = await adminBucket().file(voice.storagePath).getSignedUrl({
    version: "v4",
    action: "read",
    expires,
    responseType: "audio/mpeg",
  });
  return { url, expiresAt: new Date(expires).toISOString() };
}

/** Sous-titres de la voix enregistrée, lus dans son alignement. Null s'il est absent ou illisible. */
export async function voiceSubtitles(voice: Voice): Promise<SubtitleCue[] | null> {
  const file = adminBucket().file(voice.alignmentPath);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [content] = await file.download();
  let data: unknown;
  try {
    data = JSON.parse(content.toString("utf8"));
  } catch {
    return null;
  }
  const alignment = readAlignment(data);
  return alignment && subtitleCues(alignment);
}

/**
 * Génère la voix du script, une scène par appel facturé, puis enregistre les MP3 et l'alignement dans Storage, en privé.
 * Le propriétaire du projet doit avoir été vérifié par getProject.
 */
export async function generateVoice(
  project: Project,
  hooks?: { onBilledAttempt?: () => void },
): Promise<Voice> {
  const script = project.script;
  if (!script || script.scenes.length === 0) throw new VoiceGenerationError("script_missing", "pas de script");
  // Une voix par scène : chaque réplique a son propre MP3, nécessaire pour le duo (une voix par locuteur)
  // et pour l'avatar, qui ne doit recevoir que la parole du personnage qu'il anime.
  const cast = voiceCast(script, project.appearance, project.partner);
  // Scènes dites à deux voix : le second personnage dit le même texte, dans sa propre piste.
  const unisonCast = voiceUnisonCast(script, project.partner);
  // Caractères facturés : une scène dite à deux voix est synthétisée deux fois.
  const characters = voiceBilledCharacters(script, project.partner);
  if (characters > MAX_VOICE_CHARACTERS) {
    throw new VoiceGenerationError("text_too_long", `${characters} caractères`);
  }

  hooks?.onBilledAttempt?.();

  const parts: { audio: Buffer; alignment: Alignment; unison: Buffer | null }[] = [];
  for (const [index, scene] of script.scenes.entries()) {
    const context = {
      previous: script.scenes[index - 1]?.spokenText,
      next: script.scenes[index + 1]?.spokenText,
    };
    try {
      // Une scène à la fois : chaque appel est facturé et le suivant doit pouvoir être abandonné.
      const part = await requestSpeech(scene.spokenText, cast[index]!, context);
      const second = unisonCast[index];
      // Même phrase par le second personnage : deux pistes parallèles, une par bouche à animer.
      const unison = second ? (await requestSpeech(scene.spokenText, second, context)).audio : null;
      parts.push({ ...part, unison });
    } catch (error) {
      // Les scènes déjà synthétisées restent facturées : on les trace avant de remonter l'erreur.
      console.info("[voice] partiel", { model: VOICE_MODEL, scenes: parts.length, total: script.scenes.length });
      throw error;
    }
  }

  // Recollage sans réencodage : la durée exacte de chaque MP3 donne le décalage de l'alignement suivant.
  const tracks = parts.map((part) => readMp3(part.audio));
  const unison = parts.map((part) => (part.unison ? readMp3(part.unison) : null));
  // Une scène dite à deux voix dure le plus long des deux enregistrements : la piste principale est complétée par du silence.
  const padded = tracks.map((track, index) => {
    const second = unison[index];
    return second ? padMp3(track, second.seconds) : track;
  });
  const glued = joinMp3(padded);
  const joined = joinSceneVoices(parts.map((part, index) => ({ alignment: part.alignment, seconds: padded[index]!.seconds })));
  console.info("[voice] usage", {
    model: VOICE_MODEL,
    scenes: parts.length,
    unison: unison.filter(Boolean).length,
    characters,
    seconds: joined.durationSeconds,
    bytes: glued.audio.length,
  });

  const storagePath = `projects/${project.id}/voice.mp3`;
  const alignmentPath = `projects/${project.id}/voice-alignment.json`;
  const bucket = adminBucket();
  // Fichiers privés : ni lien public ni jeton de téléchargement ; lecture uniquement par URL signée côté serveur.
  const save = (path: string, data: Buffer | string, contentType: string) =>
    bucket.file(path).save(data, { resumable: false, contentType, metadata: { cacheControl: "private, no-store" } });
  await Promise.all([
    save(storagePath, glued.audio, "audio/mpeg"),
    save(alignmentPath, JSON.stringify(joined.alignment), "application/json"),
    // Clips Kling : la scène sans son silence de remplissage, jamais une bouche à animer sur du blanc.
    ...tracks.map((track, index) => save(voiceScenePath(project.id, index), track.audio, "audio/mpeg")),
    ...unison.flatMap((track, index) =>
      track ? [save(voiceUnisonScenePath(project.id, index), track.audio, "audio/mpeg")] : [],
    ),
  ]);

  // Scènes d'une génération précédente devenues inutiles : on les retire pour ne pas laisser d'audio orphelin.
  const previous = project.voice?.scenes ?? [];
  await Promise.all([
    ...Array.from({ length: Math.max(0, previous.length - parts.length) }, (_unused, i) =>
      bucket.file(voiceScenePath(project.id, parts.length + i)).delete({ ignoreNotFound: true }),
    ),
    // Second MP3 d'une scène qui n'est plus dite à deux voix, ou qui a disparu.
    ...previous.flatMap((timing, index) =>
      timing.unisonStoragePath && !unison[index] ? [bucket.file(timing.unisonStoragePath).delete({ ignoreNotFound: true })] : [],
    ),
  ]);

  return {
    storagePath,
    alignmentPath,
    durationSeconds: joined.durationSeconds,
    characters,
    model: VOICE_MODEL,
    // Champ absent plutôt qu'undefined : Firestore refuse undefined.
    scenes: joined.scenes.map((timing, index) => ({
      ...timing,
      character: cast[index]!,
      storagePath: voiceScenePath(project.id, index),
      ...(unisonCast[index]
        ? { unisonCharacter: unisonCast[index]!, unisonStoragePath: voiceUnisonScenePath(project.id, index) }
        : {}),
    })),
    scriptHash: textHash(voiceSignature(script)),
    character: voiceCharacter(project.appearance),
    generatedAt: new Date().toISOString(),
  };
}
