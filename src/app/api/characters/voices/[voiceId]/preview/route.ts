import { isElevenLabsVoiceId } from "@/features/projects/guest-voice";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { ElevenLabsVoiceError, fetchVoicePreviewAudio } from "@/server/providers/elevenlabs";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ voiceId: string }> };

/** Extrait ElevenLabs d'une voix du compte (CDN ou sample). Aucune synthèse. */
export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ELEVENLABS_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const voiceId = decodeURIComponent((await params).voiceId);
  if (!isElevenLabsVoiceId(voiceId)) return Response.json({ error: "voice_invalid" }, { status: 400 });
  try {
    return await fetchVoicePreviewAudio(voiceId);
  } catch (error) {
    if (error instanceof ElevenLabsVoiceError) {
      const status = error.code === "voice_invalid" ? 404 : error.code === "permission" ? 403 : 502;
      return Response.json({ error: error.code === "voice_invalid" ? "preview_unavailable" : error.code }, { status });
    }
    console.error("[guest-voice] preview failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
