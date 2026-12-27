import { errorCode } from "@/server/firebase-admin";
import { ElevenLabsVoiceError, hostStudioVoices, listAccountVoices, mergeVoiceLists } from "@/server/providers/elevenlabs";
import { getSessionUser } from "@/server/session";
import { hasEnv } from "@/server/env";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Voix du compte ElevenLabs, plus Chris et Inès du coffre si la liste échoue. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ELEVENLABS_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const hosts = hostStudioVoices();
  try {
    return Response.json({ voices: mergeVoiceLists(hosts, await listAccountVoices()) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ElevenLabsVoiceError) {
      return Response.json({ voices: hosts, listError: error.code }, { headers: NO_STORE });
    }
    console.error("[guest-voice] list failed", errorCode(error));
    return Response.json({ voices: hosts, listError: "server_error" }, { headers: NO_STORE });
  }
}
