import { errorCode } from "@/server/firebase-admin";
import { FolderActionError } from "@/server/folders";
import { deleteProjects } from "@/server/projects";
import { getSessionUser } from "@/server/session";

/** Suppression définitive, un projet après l'autre. Le corps liste les réussites et les refus. */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { projectIds?: unknown } | null;
  try {
    const items = await deleteProjects(user.uid, body?.projectIds);
    return Response.json({
      deleted: items.filter((item) => item.ok).map((item) => item.id),
      notFound: items.filter((item) => item.error === "not_found").map((item) => item.id),
      inProgress: items.filter((item) => item.error === "video_in_progress" || item.error === "render_in_progress" || item.error === "in_progress").map((item) => item.id),
      failed: items.filter((item) => item.error === "failed").map((item) => item.id),
    });
  } catch (error) {
    if (error instanceof FolderActionError) {
      const status = error.code === "too_many_writes" ? 409 : 400;
      return Response.json({ error: error.code, message: error.message }, { status });
    }
    console.error("[projects] delete many failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
