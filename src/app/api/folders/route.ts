import { isStoredId } from "@/features/projects/organization";
import { errorCode } from "@/server/firebase-admin";
import { FolderActionError, createFolder, listFolders } from "@/server/folders";
import { getSessionUser } from "@/server/session";

function folderError(error: unknown) {
  if (error instanceof FolderActionError) {
    if (error.code === "not_found" || error.code === "not_owner") return Response.json({ error: "not_found" }, { status: 404 });
    const status = error.code === "duplicate_name" || error.code === "too_many_writes" ? 409 : 400;
    const cycle = error.code === "cycle" || error.code === "too_deep" || error.code === "missing_parent";
    return Response.json({ error: error.code, message: error.message }, { status: cycle ? 422 : status });
  }
  console.error("[folders] failed", errorCode(error));
  return Response.json({ error: "server_error" }, { status: 500 });
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ folders: await listFolders(user.uid) });
  } catch (error) {
    return folderError(error);
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { name?: unknown; parentId?: unknown } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  const parentId = body.parentId === undefined || body.parentId === null ? null : body.parentId;
  if (parentId !== null && !isStoredId(parentId)) {
    return Response.json({ error: "invalid_parent", message: "Dossier parent invalide." }, { status: 400 });
  }
  try {
    const folder = await createFolder(user.uid, body.name, parentId);
    return Response.json({ folder }, { status: 201 });
  } catch (error) {
    return folderError(error);
  }
}
