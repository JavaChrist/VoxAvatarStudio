import { announcedImportKind, maxBytesForKind } from "@/features/montage/imports";
import { errorCode } from "@/server/firebase-admin";
import { getProject } from "@/server/projects";
import { getSessionUser } from "@/server/session";
import { cleanupStaleUploads, createSignedUpload } from "@/server/uploads";

type Context = { params: Promise<{ id: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };

/** Prépare un PUT signé vers Storage. Le fichier n'entre pas dans la fonction Vercel. */
export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { contentType?: unknown; size?: unknown } | null;
  const kind = typeof body?.contentType === "string" ? announcedImportKind(body.contentType) : null;
  if (!kind || typeof body?.contentType !== "string") return Response.json({ error: "file_invalid" }, { status: 415 });
  const size = body.size;
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return Response.json({ error: "invalid_input" }, { status: 400 });
  }
  if (size > maxBytesForKind(kind)) return Response.json({ error: "file_too_large" }, { status: 413 });
  try {
    const project = await getProject(user.uid, id);
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    if (project.kind !== "montage") return Response.json({ error: "not_montage" }, { status: 422 });
    await cleanupStaleUploads(user.uid);
    return Response.json(await createSignedUpload(user.uid, body.contentType), { headers: NO_STORE });
  } catch (error) {
    console.error("[imports] upload url failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
