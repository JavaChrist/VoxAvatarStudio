import "server-only";
import type { CharacterId } from "@/features/projects/appearance";

/** Variables secrètes lues côté serveur uniquement. Aucune ne porte le préfixe NEXT_PUBLIC_. */
export const SERVER_ENV_KEYS = [
  "FAL_KEY",
  "ELEVENLABS_API_KEY",
  "ELEVENLABS_VOICE_ID",
  "ELEVENLABS_VOICE_ID_INES",
  "ANTHROPIC_API_KEY",
  "FIREBASE_ADMIN_PROJECT_ID",
  "FIREBASE_ADMIN_CLIENT_EMAIL",
  "FIREBASE_ADMIN_PRIVATE_KEY",
  "ALLOWED_EMAILS",
  "GITHUB_RENDER_TOKEN",
] as const;

export type ServerEnvKey = (typeof SERVER_ENV_KEYS)[number];

export function hasEnv(key: ServerEnvKey): boolean {
  return Boolean(process.env[key]?.trim());
}

export function requireEnv(key: ServerEnvKey): string {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`Variable serveur manquante : ${key}`);
  return value;
}

/** Variable qui porte la voix ElevenLabs de Chris et d'Inès (seuls noms au coffre). */
export const VOICE_ID_KEYS = {
  chris: "ELEVENLABS_VOICE_ID",
  ines: "ELEVENLABS_VOICE_ID_INES",
} as const satisfies Record<string, ServerEnvKey>;

/** Nom de la variable de voix : hôtes au coffre ; invités `ELEVENLABS_VOICE_ID_<ID>` sans obligation de coffre. */
export function voiceEnvKey(character: CharacterId): string {
  if (character === "chris" || character === "ines") return VOICE_ID_KEYS[character];
  return `ELEVENLABS_VOICE_ID_${character.replace(/-/g, "_").toUpperCase()}`;
}

/** Vrai si la clé et la voix **hôte** (Chris / Inès) sont au coffre. Les invités : `isVoiceReady` (Firestore). */
export const isVoiceConfigured = (character: CharacterId) =>
  (character === "chris" || character === "ines") && hasEnv("ELEVENLABS_API_KEY") && Boolean(process.env[voiceEnvKey(character)]?.trim());

export function requireVoiceId(character: CharacterId): string {
  const key = voiceEnvKey(character);
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`Variable serveur manquante : ${key}`);
  return value;
}

/** E-mails autorisés à se connecter, séparés par des virgules. */
export function allowedEmails(): Set<string> {
  return new Set(
    (process.env.ALLOWED_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}
