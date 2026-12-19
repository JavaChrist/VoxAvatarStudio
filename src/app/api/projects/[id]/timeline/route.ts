import { parseSaveBody } from "@/features/montage/edit";
import { errorCode } from "@/server/firebase-admin";
import { saveTimeline } from "@/server/projects";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };

function reply(status: number, body: unknown) {
  return Response.json(body, { status, headers: NO_STORE });
}

/** Enregistre la Timeline d'un projet montage. UID et propriété uniquement côté serveur. */
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return reply(401, { error: "unauthorized" });
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const parsed = parseSaveBody(body);
  if (!parsed.ok) return reply(400, { error: parsed.error });
  try {
    const result = await saveTimeline(user.uid, id, parsed.expectedUpdatedAt, parsed.payload, parsed.guard);
    if (!result.ok) return reply(result.status, { error: result.error });
    return reply(200, { project: result.project });
  } catch (error) {
    console.error("[projects] timeline save failed", errorCode(error));
    return reply(500, { error: "server_error" });
  }
}
