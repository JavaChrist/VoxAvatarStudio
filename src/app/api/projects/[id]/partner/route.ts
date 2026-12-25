import { validatePartnerInput } from "@/features/projects/appearance";
import { hasActiveProjectAvatar } from "@/features/projects/video";
import { errorCode } from "@/server/firebase-admin";
import { commitOwnedProject, getProject, savePartner } from "@/server/projects";
import { isVideoBusy } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";

// Second personnage du projet (duo). Gratuit : les vidéos faites avec une autre apparence deviennent périmées.
type Context = { params: Promise<{ id: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Corps : { partner: { outfit, pose } | null }. null retire le second personnage. */
export async function PUT(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  const body = (await request.json().catch(() => null)) as { partner?: unknown; expectedUpdatedAt?: unknown } | null;
  if (!body || typeof body !== "object" || !("partner" in body)) return Response.json({ error: "partner_missing" }, { status: 400 });
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined;

  let project;
  try {
    project = await getProject(user.uid, id);
  } catch (error) {
    console.error("[partner] project read failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  // Une vidéo en cours garde l'apparence de son lancement : on ne change pas le duo sous elle.
  if (isVideoBusy(id) || hasActiveProjectAvatar(project)) return Response.json({ error: "video_in_progress" }, { status: 409 });

  const result = validatePartnerInput(body.partner, project.appearance);
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });

  try {
    if (expectedUpdatedAt) {
      const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, (current) => {
        if (isVideoBusy(id) || hasActiveProjectAvatar(current)) return { error: "video_in_progress", status: 409 };
        // Le personnage principal a pu changer entre la lecture et la transaction : on revalide contre l'état écrit.
        const checked = validatePartnerInput(body.partner, current.appearance);
        if (!checked.ok) return { error: checked.error, status: 400 };
        return { partner: checked.value };
      });
      if (!committed.ok) return Response.json({ error: committed.error }, { status: committed.status, headers: NO_STORE });
      return Response.json({ project: committed.project }, { headers: NO_STORE });
    }
    return Response.json({ project: await savePartner(id, result.value) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[partner] update failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
