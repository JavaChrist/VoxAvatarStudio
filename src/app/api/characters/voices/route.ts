import { errorCode } from "@/server/firebase-admin";
import { ElevenLabsVoiceError, listAccountVoices } from "@/server/providers/elevenlabs";
import { getSessionUser } from "@/server/session";
import { hasEnv } from "@/server/env";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Voix déjà présentes sur le compte ElevenLabs (bibliothèque + clones). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ELEVENLABS_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  try {
    return Response.json({ voices: await listAccountVoices() }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ElevenLabsVoiceError) {
      return Response.json({ error: error.code }, { status: error.code === "provider_busy" ? 503 : 502 });
    }
    console.error("[guest-voice] list failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
