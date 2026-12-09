import { emptyTimelineV2, parseMontageCreate } from "@/features/montage/edit";
import { isStoredId } from "@/features/projects/organization";
import { validateProjectInput } from "@/features/projects/schema";
import { errorCode } from "@/server/firebase-admin";
import { FolderActionError } from "@/server/folders";
import { createProject, listProjects } from "@/server/projects";
import { getSessionUser } from "@/server/session";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ projects: await listProjects(user.uid) });
  } catch (error) {
    console.error("[projects] list failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const record = (body ?? {}) as { folderId?: unknown; kind?: unknown };
  const montage = record.kind === "montage";
  if (record.kind !== undefined && record.kind !== "montage") {
    return Response.json({ error: "invalid_input", fields: { kind: "Type de projet refusé." } }, { status: 400 });
  }
  const parsedMontage = montage ? parseMontageCreate(body) : null;
  const parsedShort = montage ? null : validateProjectInput(body);
  if (parsedMontage && !parsedMontage.ok) return Response.json({ error: "invalid_input", fields: parsedMontage.errors }, { status: 400 });
  if (parsedShort && !parsedShort.ok) return Response.json({ error: "invalid_input", fields: parsedShort.errors }, { status: 400 });
  const value = parsedMontage?.ok
    ? {
        topic: parsedMontage.topic,
        notes: parsedMontage.notes,
        tone: "pedagogique" as const,
        duration: "15-30" as const,
        formats: ["9:16" as const],
      }
    : parsedShort?.ok
      ? parsedShort.value
      : null;
  if (!value) return Response.json({ error: "invalid_input" }, { status: 400 });
  const rawFolderId = "folderId" in record ? record.folderId : undefined;
  if (rawFolderId !== undefined && rawFolderId !== null && !isStoredId(rawFolderId)) {
    return Response.json({ error: "invalid_parent", message: "Dossier de destination invalide." }, { status: 400 });
  }

  try {
    const project = await createProject(
      user,
      value,
      rawFolderId,
      parsedMontage?.ok ? { kind: "montage", timeline: emptyTimelineV2(parsedMontage.compositionFormat) } : undefined,
    );
    return Response.json({ project }, { status: 201 });
  } catch (error) {
    if (error instanceof FolderActionError) {
      if (error.code === "not_found" || error.code === "not_owner") return Response.json({ error: "not_found" }, { status: 404 });
      const status = error.code === "missing_parent" ? 422 : 400;
      return Response.json({ error: error.code, message: error.message }, { status });
    }
    console.error("[projects] create failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
