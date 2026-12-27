import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { isGuestCharacter, isHostCharacter, type CharacterId } from "@/features/projects/appearance";
import {
  parseGuestVoiceAssignment,
  type GuestVoiceAssignment,
  type GuestVoiceSource,
} from "@/features/projects/guest-voice";
import { adminDb } from "./firebase-admin";
import { hasEnv, voiceEnvKey } from "./env";
import type { SessionUser } from "./session";

const col = () => adminDb().collection("characterVoices");

function readAssignment(characterId: CharacterId, data: Record<string, unknown> | undefined, updatedAt: Date | undefined): GuestVoiceAssignment | null {
  if (!data) return null;
  return parseGuestVoiceAssignment(
    {
      voiceId: data.voiceId,
      voiceName: data.voiceName,
      source: data.source,
      updatedAt: updatedAt?.toISOString() ?? null,
    },
    characterId,
  );
}

export async function getCharacterVoice(characterId: CharacterId): Promise<GuestVoiceAssignment | null> {
  if (!isGuestCharacter(characterId)) return null;
  const snap = await col().doc(characterId).get();
  if (!snap.exists) return null;
  return readAssignment(characterId, snap.data() as Record<string, unknown> | undefined, snap.updateTime?.toDate() ?? snap.createTime?.toDate());
}

export async function saveCharacterVoice(
  user: SessionUser,
  characterId: CharacterId,
  input: { voiceId: string; voiceName: string; source: GuestVoiceSource },
): Promise<GuestVoiceAssignment> {
  if (!isGuestCharacter(characterId)) throw new Error("not_a_guest");
  const ref = col().doc(characterId);
  await ref.set({
    characterId,
    voiceId: input.voiceId,
    voiceName: input.voiceName,
    source: input.source,
    updatedBy: user.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  const saved = await getCharacterVoice(characterId);
  if (!saved) throw new Error("voice_save_failed");
  return saved;
}

export async function clearCharacterVoice(characterId: CharacterId): Promise<GuestVoiceAssignment | null> {
  if (!isGuestCharacter(characterId)) return null;
  const previous = await getCharacterVoice(characterId);
  await col().doc(characterId).delete();
  return previous;
}

/** Vrai si la synthèse peut partir : clé API + voix hôte au coffre, ou fiche invité en base. */
export async function isVoiceReady(character: CharacterId): Promise<boolean> {
  if (!hasEnv("ELEVENLABS_API_KEY")) return false;
  if (isHostCharacter(character)) return Boolean(process.env[voiceEnvKey(character)]?.trim());
  if (!isGuestCharacter(character)) return false;
  return Boolean((await getCharacterVoice(character))?.voiceId);
}
