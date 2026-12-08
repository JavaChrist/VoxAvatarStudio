import { mediaHttp, toMediaResponse } from "@/features/projects/media";
import { errorCode } from "@/server/firebase-admin";
import { listMediaForUser } from "@/server/media";
import { getSessionUser } from "@/server/session";

/** Médias déclarés du compte. L'existence Storage n'est pas vérifiée ici. */
export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    const projectId = new URL(request.url).searchParams.get("projectId");
    return toMediaResponse(await listMediaForUser(user, projectId));
  } catch (error) {
    console.error("[media] list failed", errorCode(error));
    return toMediaResponse(mediaHttp(500, { error: "server_error" }));
  }
}
