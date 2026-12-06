import { errorCode } from "@/server/firebase-admin";
import { FolderActionError } from "@/server/folders";
import { setProjectFlags } from "@/server/projects";
import { getSessionUser } from "@/server/session";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { projectIds?: unknown; favorite?: unknown; archived?: unknown } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  const patch: { favorite?: boolean; archived?: boolean } = {};
  if ("favorite" in body) {
    if (typeof body.favorite !== "boolean") return Response.json({ error: "empty_patch", message: "Favori invalide." }, { status: 400 });
    patch.favorite = body.favorite;
  }
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return Response.json({ error: "empty_patch", message: "Archivage invalide." }, { status: 400 });
    patch.archived = body.archived;
  }
  try {
    const result = await setProjectFlags(user.uid, body.projectIds, patch);
    return Response.json(result);
  } catch (error) {
    if (error instanceof FolderActionError) {
      if (error.code === "not_found" || error.code === "not_owner") return Response.json({ error: "not_found" }, { status: 404 });
      const status = error.code === "too_many_writes" ? 409 : 400;
      return Response.json({ error: error.code, message: error.message }, { status });
    }
    console.error("[projects] flags failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
