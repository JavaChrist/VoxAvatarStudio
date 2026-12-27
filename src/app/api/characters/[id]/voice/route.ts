import { characterLabel, isGuestCharacter } from "@/features/projects/appearance";
import { parseGuestVoicePut } from "@/features/projects/guest-voice";
import { clearCharacterVoice, getCharacterVoice, saveCharacterVoice } from "@/server/character-voices";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { deleteAccountVoice, ElevenLabsVoiceError, hostStudioVoices, listAccountVoices, mergeVoiceLists } from "@/server/providers/elevenlabs";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };

const guestId = (raw: string) => {
  const id = decodeURIComponent(raw);
  return isGuestCharacter(id) ? id : null;
};

async function releaseIvc(previous: { source: string; voiceId: string } | null) {
  if (previous?.source !== "ivc") return;
  await deleteAccountVoice(previous.voiceId);
}

export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const id = guestId((await params).id);
  if (!id) return Response.json({ error: "not_a_guest" }, { status: 400 });
  try {
    return Response.json({ assignment: await getCharacterVoice(id) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[guest-voice] read failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ELEVENLABS_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const id = guestId((await params).id);
  if (!id) return Response.json({ error: "not_a_guest" }, { status: 400 });

  const parsed = parseGuestVoicePut(await request.json().catch(() => null), id);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });

  try {
    let listed = hostStudioVoices();
    try {
      listed = mergeVoiceLists(listed, await listAccountVoices());
    } catch (error) {
      console.error("[guest-voice] list skipped on assign", errorCode(error));
    }
    const chosen = listed.find((voice) => voice.id === parsed.voiceId);
    const previous = await getCharacterVoice(id);
    const assignment = await saveCharacterVoice(user, id, {
      voiceId: parsed.voiceId,
      voiceName: chosen?.name ?? parsed.voiceId,
      source: "library",
    });
    if (previous && previous.voiceId !== assignment.voiceId) {
      try {
        await releaseIvc(previous);
      } catch (error) {
        console.error("[guest-voice] previous ivc not deleted", errorCode(error));
      }
    }
    return Response.json({ assignment }, { headers: NO_STORE });
  } catch (error) {
    console.error("[guest-voice] assign failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const id = guestId((await params).id);
  if (!id) return Response.json({ error: "not_a_guest" }, { status: 400 });
  try {
    const previous = await getCharacterVoice(id);
    try {
      await releaseIvc(previous);
    } catch (error) {
      if (error instanceof ElevenLabsVoiceError) {
        return Response.json({ error: error.code }, { status: error.code === "provider_busy" ? 503 : 502 });
      }
      throw error;
    }
    await clearCharacterVoice(id);
    return Response.json({ assignment: null, character: characterLabel(id) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[guest-voice] clear failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
