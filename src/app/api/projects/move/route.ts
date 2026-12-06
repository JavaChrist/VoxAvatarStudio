import { errorCode } from "@/server/firebase-admin";
import { FolderActionError } from "@/server/folders";
import { moveProjects } from "@/server/projects";
import { getSessionUser } from "@/server/session";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { projectIds?: unknown; folderId?: unknown } | null;
  if (!body || typeof body !== "object" || !("folderId" in body)) {
    return Response.json({ error: "invalid_parent", message: "Indique le dossier de destination, ou null pour Non classés." }, { status: 400 });
  }
  try {
    const moved = await moveProjects(user.uid, body.projectIds, body.folderId);
    return Response.json(moved);
  } catch (error) {
    if (error instanceof FolderActionError) {
      if (error.code === "not_found" || error.code === "not_owner") return Response.json({ error: "not_found" }, { status: 404 });
      const status = error.code === "duplicate_name" || error.code === "too_many_writes" ? 409 : 400;
      const unprocessable = error.code === "cycle" || error.code === "too_deep" || error.code === "missing_parent";
      return Response.json({ error: error.code, message: error.message }, { status: unprocessable ? 422 : status });
    }
    console.error("[projects] move failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
