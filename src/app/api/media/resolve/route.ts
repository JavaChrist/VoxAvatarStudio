import { mediaHttp, toMediaResponse } from "@/features/projects/media";
import { errorCode } from "@/server/firebase-admin";
import { resolveMediaFromRequest } from "@/server/media";
import { getSessionUser } from "@/server/session";

/** Résout des références Timeline. Corps : { items, wantUrl? }. */
export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    return toMediaResponse(await resolveMediaFromRequest(user, request));
  } catch (error) {
    console.error("[media] resolve failed", errorCode(error));
    return toMediaResponse(mediaHttp(500, { error: "server_error" }));
  }
}
