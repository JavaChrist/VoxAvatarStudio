import { isStoredId } from "@/features/projects/organization";
import { FolderActionError, deleteFolder, updateFolder } from "@/server/folders";
import { errorCode } from "@/server/firebase-admin";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

function folderError(error: unknown) {
  if (error instanceof FolderActionError) {
    if (error.code === "not_found" || error.code === "not_owner") return Response.json({ error: "not_found" }, { status: 404 });
    const status = error.code === "duplicate_name" || error.code === "too_many_writes" || error.code === "conflict" ? 409 : 400;
    const cycle = error.code === "cycle" || error.code === "too_deep" || error.code === "missing_parent";
    return Response.json({ error: error.code, message: error.message }, { status: cycle ? 422 : status });
  }
  console.error("[folders] failed", errorCode(error));
  return Response.json({ error: "server_error" }, { status: 500 });
}

export async function PATCH(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isStoredId(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { name?: unknown; parentId?: unknown; expectedUpdatedAt?: unknown } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  const patch: { name?: unknown; parentId?: string | null } = {};
  if ("name" in body) patch.name = body.name;
  if ("parentId" in body) {
    if (body.parentId !== null && !isStoredId(body.parentId)) {
      return Response.json({ error: "invalid_parent", message: "Dossier parent invalide." }, { status: 400 });
    }
    patch.parentId = body.parentId;
  }
  try {
    const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined;
    const folder = await updateFolder(user.uid, id, patch, expectedUpdatedAt);
    return Response.json({ folder });
  } catch (error) {
    return folderError(error);
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isStoredId(id)) return Response.json({ error: "not_found" }, { status: 404 });
  try {
    await deleteFolder(user.uid, id);
    return Response.json({ deleted: id });
  } catch (error) {
    return folderError(error);
  }
}
