import { validateProjectInput } from "@/features/projects/schema";
import { errorCode } from "@/server/firebase-admin";
import { readAnimationPrompt } from "@/features/projects/animation";
import { commitOwnedProject, deleteProjects, getProject, saveAnimationPrompt, saveMontageOptions, saveSettings } from "@/server/projects";
import { targetSecondsOf } from "@/server/script-generation";
import { withScriptLock } from "@/server/script-lock";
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
  const body = (await request.json().catch(() => null)) as {
    notes?: unknown;
    tone?: unknown;
    duration?: unknown;
    showTitle?: unknown;
    showCaptions?: unknown;
    animationPrompt?: unknown;
    expectedUpdatedAt?: unknown;
  } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined;
  if (body.animationPrompt !== undefined && body.showTitle === undefined && body.notes === undefined && body.tone === undefined && body.duration === undefined) {
    const animationPrompt = readAnimationPrompt(body.animationPrompt);
    if (animationPrompt === null) return Response.json({ error: "invalid_input" }, { status: 400 });
    try {
      if (expectedUpdatedAt) {
        const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, { animationPrompt });
        if (!committed.ok) {
          return Response.json({ error: committed.error }, { status: committed.status });
        }
        return Response.json({ project: committed.project });
      }
      const project = await getProject(user.uid, id);
      if (!project) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json({ project: await saveAnimationPrompt(id, animationPrompt) });
    } catch (error) {
      console.error("[projects] animation prompt failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
  }
  if (body.showTitle !== undefined || body.showCaptions !== undefined) {
    if (typeof body.showTitle !== "boolean" || typeof body.showCaptions !== "boolean") {
      return Response.json({ error: "invalid_input" }, { status: 400 });
    }
    try {
      if (expectedUpdatedAt) {
        const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, {
          showTitle: body.showTitle,
          showCaptions: body.showCaptions,
        });
        if (!committed.ok) {
          return Response.json({ error: committed.error }, { status: committed.status });
        }
        return Response.json({ project: committed.project });
      }
      const project = await getProject(user.uid, id);
      if (!project) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json({ project: await saveMontageOptions(id, { showTitle: body.showTitle, showCaptions: body.showCaptions }) });
    } catch (error) {
      console.error("[projects] montage options failed", errorCode(error));
      return Response.json({ error: "server_error" }, { status: 500 });
    }
  }
  // La validation commune lirait une note d'un autre type comme vide, et effacerait donc la note enregistrée.
  if (body.notes != null && typeof body.notes !== "string") {
    return Response.json({ error: "invalid_input", fields: { notes: "Les notes doivent être du texte." } }, { status: 400 });
  }
  try {
    // Sous le verrou du script : une génération ou un ajustement en cours réenregistrerait l'ancienne cible.
    const locked = await withScriptLock(id, async () => {
      if (expectedUpdatedAt) {
        let fields: Record<string, unknown> | { error: string; status: number } | null = null;
        const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, (project) => {
          const result = validateProjectInput({
            topic: project.topic,
            formats: project.formats,
            notes: body.notes ?? project.notes,
            tone: body.tone ?? project.tone,
            duration: body.duration ?? project.duration,
          });
          if (!result.ok) {
            fields = { error: "invalid_input", status: 400, details: result.errors };
            return { error: "invalid_input", status: 400 };
          }
          const { notes, tone, duration } = result.value;
          const retarget = project.script && duration !== project.duration;
          const patch: Record<string, unknown> = { notes, tone, duration };
          if (retarget) patch["script.targetSeconds"] = targetSecondsOf({ ...project, duration });
          return patch;
        });
        if (!committed.ok) {
          if (committed.error === "invalid_input" && fields && "details" in fields) {
            return Response.json({ error: "invalid_input", fields: (fields as { details: unknown }).details }, { status: 400 });
          }
          return Response.json({ error: committed.error }, { status: committed.status });
        }
        return Response.json({ project: committed.project });
      }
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
    const [item] = await deleteProjects(user.uid, [id]);
    if (item?.ok) return new Response(null, { status: 204 });
    if (!item || item.error === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
    if (item.error === "failed") return Response.json({ error: "server_error" }, { status: 500 });
    return Response.json({ error: item.error }, { status: 409 });
  } catch (error) {
    console.error("[projects] delete failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
