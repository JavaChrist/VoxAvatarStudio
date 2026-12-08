import { IMPORT_ERROR_LABELS } from "@/features/montage/imports";
import { errorCode } from "@/server/firebase-admin";
import { createMontageImport, IMPORT_UPLOAD_ERROR_STATUS, ImportUploadError } from "@/server/imports";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

/** Finalise un import déjà envoyé dans Storage. Corps : { uploadId, fileName, contentType, durationSeconds? }. */
export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    uploadId?: unknown;
    fileName?: unknown;
    contentType?: unknown;
    durationSeconds?: unknown;
  } | null;
  try {
    const imported = await createMontageImport(user, id, body?.uploadId, body?.fileName, body?.contentType, body?.durationSeconds);
    return Response.json({ import: imported }, { status: 201 });
  } catch (error) {
    if (error instanceof ImportUploadError) {
      return Response.json(
        { error: error.code, message: IMPORT_ERROR_LABELS[error.code] },
        { status: IMPORT_UPLOAD_ERROR_STATUS[error.code] },
      );
    }
    console.error("[imports] create failed", errorCode(error));
    return Response.json({ error: "server_error", message: IMPORT_ERROR_LABELS.server_error }, { status: 500 });
  }
}
