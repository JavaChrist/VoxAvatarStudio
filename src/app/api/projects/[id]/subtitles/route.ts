import { formatSubtitles, isSubtitleFormat, SUBTITLE_CONTENT_TYPES } from "@/features/projects/subtitles";
import { contentDisposition, subtitleFileName } from "@/server/file-name";
import { errorCode } from "@/server/firebase-admin";
import { getProject } from "@/server/projects";
import { getSessionUser } from "@/server/session";
import { voiceSubtitles } from "@/server/voice";

/** Sous-titres de la voix enregistrée (gratuit). Paramètre : ?format=srt (par défaut) ou vtt. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const format = new URL(request.url).searchParams.get("format") ?? "srt";
  if (!isSubtitleFormat(format)) return Response.json({ error: "invalid_input" }, { status: 400 });

  try {
    const project = await getProject(user.uid, id);
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    if (!project.voice) return Response.json({ error: "no_voice" }, { status: 404 });
    const cues = await voiceSubtitles(project.voice);
    if (!cues) return Response.json({ error: "subtitles_unavailable" }, { status: 404 });
    return new Response(formatSubtitles(cues, format), {
      headers: {
        "Content-Type": SUBTITLE_CONTENT_TYPES[format],
        "Content-Disposition": contentDisposition("attachment", subtitleFileName(project.topic, format)),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("[subtitles] failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
