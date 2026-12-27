// Voix des invités : identifiant ElevenLabs enregistré dans l'app (Firestore), pas dans le coffre.
// Chris et Inès restent sur ELEVENLABS_VOICE_ID / ELEVENLABS_VOICE_ID_INES.
import { appearanceCharacter, isGuestCharacter, type Appearance, type CharacterId } from "./appearance.ts";

export const GUEST_VOICE_SOURCES = ["library", "ivc"] as const;
export type GuestVoiceSource = (typeof GUEST_VOICE_SOURCES)[number];

export interface GuestVoiceAssignment {
  characterId: CharacterId;
  voiceId: string;
  voiceName: string;
  source: GuestVoiceSource;
  updatedAt: string | null;
}

export interface GuestVoiceLibraryItem {
  id: string;
  name: string;
  previewUrl?: string;
  sampleId?: string;
}

const SAMPLE_ID_PATTERN = /^[a-zA-Z0-9_-]{6,80}$/;

/** URL d'extrait audio https uniquement (pas de javascript: ni http). */
export function parseHttpsAudioUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function firstSampleId(samples: unknown): string | undefined {
  if (!Array.isArray(samples)) return undefined;
  for (const entry of samples) {
    if (!entry || typeof entry !== "object") continue;
    const sampleId = (entry as Record<string, unknown>).sample_id;
    if (typeof sampleId === "string" && SAMPLE_ID_PATTERN.test(sampleId)) return sampleId;
  }
  return undefined;
}

export function parseElevenLabsVoiceList(body: unknown): GuestVoiceLibraryItem[] {
  const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const voices = Array.isArray(root.voices) ? root.voices : [];
  return voices.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const voice = entry as Record<string, unknown>;
    const id = typeof voice.voice_id === "string" ? voice.voice_id : "";
    const name = typeof voice.name === "string" ? voice.name.trim() : "";
    if (!id) return [];
    const sharing = voice.sharing && typeof voice.sharing === "object" ? (voice.sharing as Record<string, unknown>) : {};
    const previewUrl = parseHttpsAudioUrl(voice.preview_url) ?? parseHttpsAudioUrl(sharing.preview_url);
    const sampleId = firstSampleId(voice.samples);
    return [{ id, name: name || id, ...(previewUrl ? { previewUrl } : {}), ...(sampleId ? { sampleId } : {}) }];
  });
}

/** Plafond de l'extrait (limite d'entrée d'une fonction Vercel ~4,5 Mo). Préférer un MP3 d'1 à 2 min. */
export const GUEST_VOICE_MAX_BYTES = 4 * 1024 * 1024;

/** Texte à lire à voix haute pour un clone : phrases variées, vouvoiement, français courant. */
export const GUEST_VOICE_READING_TEXT = `Bonjour, je vous remercie d'écouter cet enregistrement. Je vais lire quelques phrases naturelles, avec des questions, des chiffres et des liaisons, pour que la voix soit fidèle.

Aujourd'hui il est treize heures trente. Pouvez-vous répéter, s'il vous plaît ? Oui, bien sûr. Non, pas tout à fait. J'aime le café, le pain chaud, les voyages en train et les conversations calmes.

Les oiseaux chantent près de la fenêtre. Trois, six, neuf, douze. Nous ouvrons la porte, nous fermons la fenêtre, nous parlons distinctement sans crier.

Si vous avez un instant, je vous explique : le ciel est bleu, la mer est vaste, et demain sera une journée ordinaire. Merci beaucoup, à bientôt.`;

const VOICE_ID_PATTERN = /^[a-zA-Z0-9]{10,64}$/;

export const isElevenLabsVoiceId = (value: unknown): value is string =>
  typeof value === "string" && VOICE_ID_PATTERN.test(value);

const isSource = (value: unknown): value is GuestVoiceSource =>
  typeof value === "string" && (GUEST_VOICE_SOURCES as readonly string[]).includes(value);

export function parseGuestVoiceAssignment(raw: unknown, characterId: CharacterId): GuestVoiceAssignment | null {
  if (!isGuestCharacter(characterId) || !raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (!isElevenLabsVoiceId(data.voiceId)) return null;
  const voiceName = typeof data.voiceName === "string" ? data.voiceName.trim().slice(0, 80) : "";
  if (!isSource(data.source)) return null;
  const updatedAt = typeof data.updatedAt === "string" && data.updatedAt.trim() ? data.updatedAt : null;
  return { characterId, voiceId: data.voiceId, voiceName: voiceName || data.voiceId, source: data.source, updatedAt };
}

/** Corps JSON pour associer une voix déjà présente sur le compte ElevenLabs. */
export function parseGuestVoicePut(raw: unknown, characterId: CharacterId): { ok: true; voiceId: string } | { ok: false; error: string } {
  if (!isGuestCharacter(characterId)) return { ok: false, error: "not_a_guest" };
  const data = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  if (!isElevenLabsVoiceId(data.voiceId)) return { ok: false, error: "voice_invalid" };
  return { ok: true, voiceId: data.voiceId };
}

export function guestIdsOnProject(appearance: Appearance | null, partner: Appearance | null): CharacterId[] {
  const ids = [appearance, partner]
    .filter((item): item is Appearance => item !== null)
    .map(appearanceCharacter)
    .filter(isGuestCharacter);
  return [...new Set(ids)];
}

export type GuestVoiceProviderCode =
  | "provider_busy"
  | "provider_error"
  | "voice_invalid"
  | "quota"
  | "permission"
  | "slots"
  | "plan"
  | "sample_invalid";

function elevenLabsDetail(body: unknown): { code: string; status: string; message: string; requestId: string } {
  const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const detail = root.detail;
  const fields = detail && typeof detail === "object" && !Array.isArray(detail) ? (detail as Record<string, unknown>) : {};
  const text = typeof detail === "string" ? detail : typeof fields.message === "string" ? fields.message : "";
  return {
    code: typeof fields.code === "string" ? fields.code : "",
    status: typeof fields.status === "string" ? fields.status : "",
    message: text,
    requestId: typeof fields.request_id === "string" ? fields.request_id : "",
  };
}

/** Traduit une erreur ElevenLabs en code UI, sans coller le corps brut à l'écran. */
export function mapElevenLabsVoiceFailure(httpStatus: number, body: unknown): { code: GuestVoiceProviderCode; log: string } {
  const detail = elevenLabsDetail(body);
  const token = `${detail.status} ${detail.code} ${detail.message}`.toLowerCase();
  const log = `http ${httpStatus} status=${detail.status || "-"} code=${detail.code || "-"} req=${detail.requestId || "-"}`;
  if (httpStatus === 429) return { code: "provider_busy", log };
  if (token.includes("missing_permissions") || token.includes("insufficient_permissions") || token.includes("voices_write")) {
    return { code: "permission", log };
  }
  if (token.includes("voice_limit_reached")) return { code: "slots", log };
  if (token.includes("can_not_use_instant_voice_cloning")) return { code: "plan", log };
  if (token.includes("quota_exceeded") || token.includes("insufficient_credits")) return { code: "quota", log };
  if (token.includes("audio_too_short") || token.includes("too short")) return { code: "sample_invalid", log };
  if (token.includes("invalid_api_key") || httpStatus === 401) return { code: "permission", log };
  if (httpStatus === 403) return { code: "permission", log };
  if (httpStatus === 422) return { code: "sample_invalid", log };
  return { code: "provider_error", log };
}

