import { hasActiveRender } from "@/features/projects/render";
import { validateProjectInput } from "@/features/projects/schema";
import { hasActiveAvatar } from "@/features/projects/video";
import { errorCode } from "@/server/firebase-admin";
import { deleteProject, getProject, saveSettings } from "@/server/projects";
import { targetSecondsOf } from "@/server/script-generation";
import { withRenderLock, withScriptLock, withVideoLock, withVoiceLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const project = await getProject(user.uid, id);
    // 404 aussi pour le projet d'un autre compte : on ne révèle pas qu'il existe.
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json({ project });
  } catch (error) {
    console.error("[projects] get failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * Modifie les notes, le ton ou la durée (gratuit : aucun appel à Claude). Corps : { notes?, tone?, duration? }.
 * Une nouvelle durée devient aussi la cible du script existant, dont le texte reste inchangé.
 */
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { notes?: unknown; tone?: unknown; duration?: unknown } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  // La validation commune lirait une note d'un autre type comme vide, et effacerait donc la note enregistrée.
  if (body.notes != null && typeof body.notes !== "string") {
    return Response.json({ error: "invalid_input", fields: { notes: "Les notes doivent être du texte." } }, { status: 400 });
  }
  try {
    // Sous le verrou du script : une génération ou un ajustement en cours réenregistrerait l'ancienne cible.
    const locked = await withScriptLock(id, async () => {
      const project = await getProject(user.uid, id);
      if (!project) return Response.json({ error: "not_found" }, { status: 404 });
      const result = validateProjectInput({
        topic: project.topic,
        formats: project.formats,
        notes: body.notes ?? project.notes,
        tone: body.tone ?? project.tone,
        duration: body.duration ?? project.duration,
      });
      if (!result.ok) return Response.json({ error: "invalid_input", fields: result.errors }, { status: 400 });
      const { notes, tone, duration } = result.value;
      const retarget = project.script && duration !== project.duration;
      const target = retarget ? targetSecondsOf({ ...project, duration }) : null;
      return Response.json({ project: await saveSettings(id, { notes, tone, duration }, target) });
    });
    return locked ? locked.value : Response.json({ error: "in_progress" }, { status: 409 });
  } catch (error) {
    console.error("[projects] update failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/** Supprime définitivement le projet et ses fichiers. Refusé pendant une génération de script, de voix, de vidéo ou un rendu. */
export async function DELETE(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    // Une vidéo payée est en cours chez fal : on attend qu'elle soit copiée (ou bloquée) avant de tout effacer.
    const project = await getProject(user.uid, id);
    if (project && hasActiveAvatar(project.avatars)) return Response.json({ error: "video_in_progress" }, { status: 409 });
    // Un rendu écrirait encore sa vidéo dans le dossier du projet après la suppression.
    if (project && hasActiveRender(project.renders)) return Response.json({ error: "render_in_progress" }, { status: 409 });
    // Tous les verrous : aucune génération ni aucun rendu ne peut démarrer pendant la suppression, ni être en cours.
    const result = await withScriptLock(id, () =>
      withVoiceLock(id, () => withVideoLock(id, () => withRenderLock(id, () => deleteProject(user.uid, id)))),
    );
    // undefined : l'un des verrous était déjà pris.
    const deleted = result?.value?.value?.value?.value;
    if (deleted === undefined) return Response.json({ error: "in_progress" }, { status: 409 });
    if (!deleted) return Response.json({ error: "not_found" }, { status: 404 });
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error("[projects] delete failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
