import { errorCode } from "@/server/firebase-admin";
import { duplicateProject } from "@/server/projects";
import { getSessionUser } from "@/server/session";

/** Copie le script et les réglages dans un nouveau projet (gratuit). Aucun média ni budget n'est repris. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const result = await duplicateProject(user.uid, id);
    if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status });
    return Response.json({ id: result.id }, { status: 201 });
  } catch (error) {
    console.error("[projects] duplicate failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
