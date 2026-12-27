import { characterLabel, isGuestCharacter } from "@/features/projects/appearance";
import { GUEST_VOICE_MAX_BYTES } from "@/features/projects/guest-voice";
import { detectMusicType } from "@/features/music/schema";
import { getCharacterVoice, saveCharacterVoice } from "@/server/character-voices";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { createInstantVoiceClone, deleteAccountVoice, ElevenLabsVoiceError } from "@/server/providers/elevenlabs";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };

export const maxDuration = 60;

const EXTENSION: Record<string, string> = { "audio/mpeg": "mp3", "audio/wav": "wav", "audio/mp4": "m4a" };

export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ELEVENLABS_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const id = decodeURIComponent((await params).id);
  if (!isGuestCharacter(id)) return Response.json({ error: "not_a_guest" }, { status: 400 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size <= 0) return Response.json({ error: "sample_missing" }, { status: 400 });
  if (file.size > GUEST_VOICE_MAX_BYTES) return Response.json({ error: "sample_too_large" }, { status: 413 });

  const buffer = Buffer.from(await file.arrayBuffer());
  const kind = detectMusicType(buffer.subarray(0, 16));
  if (!kind) return Response.json({ error: "sample_invalid" }, { status: 415 });

  try {
    const previous = await getCharacterVoice(id);
    const clone = await createInstantVoiceClone({
      name: `Vox · ${characterLabel(id)}`,
      bytes: buffer,
      fileName: `${id}.${EXTENSION[kind] ?? "mp3"}`,
      contentType: kind,
    });
    const assignment = await saveCharacterVoice(user, id, {
      voiceId: clone.voiceId,
      voiceName: `Vox · ${characterLabel(id)}`,
      source: "ivc",
    });
    if (previous && previous.voiceId !== assignment.voiceId && previous.source === "ivc") {
      try {
        await deleteAccountVoice(previous.voiceId);
      } catch (error) {
        console.error("[guest-voice] previous ivc not deleted", errorCode(error));
      }
    }
    return Response.json({ assignment, requiresVerification: clone.requiresVerification }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof ElevenLabsVoiceError) {
      return Response.json({ error: error.code }, { status: error.code === "provider_busy" ? 503 : 502 });
    }
    console.error("[guest-voice] clone failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
