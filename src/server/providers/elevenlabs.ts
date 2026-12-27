import "server-only";
import { isHostCharacter, type CharacterId } from "@/features/projects/appearance";
import {
  mapElevenLabsVoiceFailure,
  parseElevenLabsVoiceList,
  type GuestVoiceLibraryItem,
  type GuestVoiceProviderCode,
} from "@/features/projects/guest-voice";
import { getCharacterVoice } from "../character-voices";
import { hasEnv, requireEnv, requireVoiceId, voiceEnvKey } from "../env";

const API = "https://api.elevenlabs.io/v1";

/** Appel authentifié à l'API ElevenLabs. La clé reste côté serveur. */
export function elevenLabsFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("xi-api-key", requireEnv("ELEVENLABS_API_KEY"));
  return fetch(`${API}${path}`, { ...init, headers });
}

export class ElevenLabsVoiceError extends Error {
  constructor(
    readonly code: GuestVoiceProviderCode,
    detail: string,
  ) {
    super(detail);
  }
}

async function throwFromElevenLabs(response: Response, action: string): Promise<never> {
  const text = await response.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const mapped = mapElevenLabsVoiceFailure(response.status, body);
  console.error("[guest-voice]", action, mapped.log);
  throw new ElevenLabsVoiceError(mapped.code, mapped.log);
}

/** Identifiant ElevenLabs utilisé pour la synthèse : coffre pour Chris/Inès, fiche invité sinon. */
export async function resolveVoiceId(character: CharacterId): Promise<string> {
  if (isHostCharacter(character)) return requireVoiceId(character);
  const assigned = await getCharacterVoice(character);
  if (!assigned?.voiceId) throw new Error(`Voix invitée manquante : ${character}`);
  return assigned.voiceId;
}

/** Voix Chris et Inès déjà au coffre : utilisables même si la liste du compte est illisible. */
export function hostStudioVoices(): GuestVoiceLibraryItem[] {
  const hosts: GuestVoiceLibraryItem[] = [];
  if (hasEnv("ELEVENLABS_API_KEY") && process.env[voiceEnvKey("chris")]?.trim()) {
    hosts.push({ id: requireVoiceId("chris"), name: "Chris" });
  }
  if (hasEnv("ELEVENLABS_API_KEY") && process.env[voiceEnvKey("ines")]?.trim()) {
    hosts.push({ id: requireVoiceId("ines"), name: "Inès" });
  }
  return hosts;
}

export function mergeVoiceLists(...lists: GuestVoiceLibraryItem[][]): GuestVoiceLibraryItem[] {
  const byId = new Map<string, GuestVoiceLibraryItem>();
  for (const list of lists) {
    for (const voice of list) {
      const previous = byId.get(voice.id);
      if (!previous) {
        byId.set(voice.id, { ...voice });
        continue;
      }
      if (!previous.previewUrl && voice.previewUrl) previous.previewUrl = voice.previewUrl;
      if (!previous.sampleId && voice.sampleId) previous.sampleId = voice.sampleId;
    }
  }
  return [...byId.values()];
}

export async function listAccountVoices(): Promise<GuestVoiceLibraryItem[]> {
  const key = requireEnv("ELEVENLABS_API_KEY");
  const urls = ["https://api.elevenlabs.io/v2/voices?page_size=100", "https://api.elevenlabs.io/v1/voices"];
  let last: Response | null = null;
  for (const url of urls) {
    const response = await fetch(url, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(20_000) });
    if (response.ok) return parseElevenLabsVoiceList(await response.json());
    last = response;
  }
  if (last) await throwFromElevenLabs(last, "list");
  return [];
}

export async function createInstantVoiceClone(input: {
  name: string;
  bytes: Buffer;
  fileName: string;
  contentType: string;
}): Promise<{ voiceId: string; requiresVerification: boolean }> {
  const form = new FormData();
  form.set("name", input.name);
  form.append("files", new Blob([new Uint8Array(input.bytes)], { type: input.contentType }), input.fileName);
  const response = await elevenLabsFetch("/voices/add", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) await throwFromElevenLabs(response, "ivc");
  const body = (await response.json()) as { voice_id?: unknown; requires_verification?: unknown };
  if (typeof body.voice_id !== "string" || !body.voice_id) throw new ElevenLabsVoiceError("voice_invalid", "ivc sans voice_id");
  return { voiceId: body.voice_id, requiresVerification: body.requires_verification === true };
}

/** Extrait public ou premier sample du compte — pas de synthèse TTS. */
export async function fetchVoicePreviewAudio(voiceId: string): Promise<Response> {
  const response = await elevenLabsFetch(`/voices/${encodeURIComponent(voiceId)}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) await throwFromElevenLabs(response, "preview");
  const listed = parseElevenLabsVoiceList({ voices: [await response.json()] });
  const item = listed[0];
  if (item?.previewUrl) {
    const audio = await fetch(item.previewUrl, { signal: AbortSignal.timeout(20_000) });
    if (audio.ok && audio.body) {
      return new Response(audio.body, {
        headers: {
          "Content-Type": audio.headers.get("content-type") || "audio/mpeg",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
  }
  if (item?.sampleId) {
    const sample = await elevenLabsFetch(
      `/voices/${encodeURIComponent(voiceId)}/samples/${encodeURIComponent(item.sampleId)}/audio`,
      { signal: AbortSignal.timeout(20_000) },
    );
    if (!sample.ok) await throwFromElevenLabs(sample, "preview-sample");
    return new Response(sample.body, {
      headers: {
        "Content-Type": sample.headers.get("content-type") || "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
      },
    });
  }
  throw new ElevenLabsVoiceError("voice_invalid", "preview missing");
}

/** Retire un clone du compte ElevenLabs. Les voix de bibliothèque ne sont pas touchées ici. */
export async function deleteAccountVoice(voiceId: string): Promise<void> {
  const response = await elevenLabsFetch(`/voices/${encodeURIComponent(voiceId)}`, {
    method: "DELETE",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return;
  if (!response.ok) await throwFromElevenLabs(response, "delete");
}
