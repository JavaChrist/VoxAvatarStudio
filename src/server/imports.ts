import "server-only";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import {
  detectImportType,
  importStoragePath,
  maxBytesForKind,
  announcedImportKind,
  sniffBytesForKind,
  sanitizeImportName,
  type MontageImport,
} from "@/features/montage/imports";
import { probeMediaDurationSeconds } from "@/features/media/probe-duration";
import { isUsableDuration } from "@/features/montage/media-duration";
import { MCP_INSPECT_PROBE_BYTES } from "@/features/mcp/inspect-media";
import { adminBucket, adminDb } from "./firebase-admin";
import { getProject } from "./projects";
import { stagedUpload } from "./uploads";
import type { SessionUser } from "./session";
import type { File as GcsFile } from "@google-cloud/storage";

export class ImportUploadError extends Error {
  constructor(readonly code: "upload_missing" | "file_too_large" | "file_invalid" | "not_found" | "not_montage") {
    super(code);
  }
}

export const IMPORT_UPLOAD_ERROR_STATUS: Record<ImportUploadError["code"], number> = {
  upload_missing: 404,
  file_too_large: 413,
  file_invalid: 415,
  not_found: 404,
  not_montage: 422,
};

/**
 * Finalise un import : vérifie le fichier en attente (tête seulement), le déplace sous projects/{id}/imports/,
 * déclare les métadonnées. Le fichier complet ne transite pas par la fonction.
 */
export async function finalizeStagedImport(
  uid: string,
  projectId: string,
  staged: GcsFile,
  fileName: unknown,
  announcedType: unknown,
  durationSeconds: unknown,
): Promise<MontageImport> {
  const project = await getProject(uid, projectId);
  if (!project) throw new ImportUploadError("not_found");
  if (project.kind !== "montage") throw new ImportUploadError("not_montage");
  const [exists] = await staged.exists();
  if (!exists) throw new ImportUploadError("upload_missing");

  const reject = async (code: ImportUploadError["code"]) => {
    await staged.delete({ ignoreNotFound: true }).catch(() => undefined);
    return new ImportUploadError(code);
  };

  if (typeof announcedType !== "string") throw await reject("file_invalid");
  const kind = announcedImportKind(announcedType);
  if (!kind) throw await reject("file_invalid");

  const [metadata] = await staged.getMetadata();
  const sizeBytes = Number(metadata.size ?? 0);
  if (!(sizeBytes > 0)) throw await reject("file_invalid");
  if (sizeBytes > maxBytesForKind(kind)) throw await reject("file_too_large");
  const sniff = sniffBytesForKind(kind);
  const [head] = await staged.download({ start: 0, end: sniff - 1 });
  const contentType = detectImportType(new Uint8Array(head), announcedType);
  if (!contentType) throw await reject("file_invalid");

  const importId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = importStoragePath(projectId, importId, contentType);
  await staged.move(storagePath);
  const file = adminBucket().file(storagePath);
  let duration =
    typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null;
  if (duration === null && (kind === "audio" || kind === "video")) {
    const probeEnd = Math.max(0, Math.min(sizeBytes, 1024 * 1024) - 1);
    const [head] = await file.download({ start: 0, end: probeEnd });
    duration = probeMediaDurationSeconds(new Uint8Array(head), contentType, sizeBytes);
  }
  const record: MontageImport = {
    id: importId,
    fileName: sanitizeImportName(fileName),
    contentType,
    kind,
    sizeBytes,
    storagePath,
    durationSeconds: duration,
    uploadedAt: new Date().toISOString(),
  };
  try {
    await file.setMetadata({ contentType, cacheControl: "private, max-age=0" });
    await adminDb()
      .collection("projects")
      .doc(projectId)
      .update(new FieldPath("imports", importId), record, "updatedAt", FieldValue.serverTimestamp());
  } catch (error) {
    await file.delete({ ignoreNotFound: true }).catch(() => undefined);
    throw error;
  }
  return record;
}

/**
 * Finalise un import : vérifie le fichier en attente (tête seulement), le déplace sous projects/{id}/imports/,
 * déclare les métadonnées. Le fichier complet ne transite pas par la fonction.
 */
export async function createMontageImport(
  user: SessionUser,
  projectId: string,
  uploadId: unknown,
  fileName: unknown,
  announcedType: unknown,
  durationSeconds: unknown,
): Promise<MontageImport> {
  const staged = stagedUpload(user.uid, uploadId);
  if (!staged) throw new ImportUploadError("upload_missing");
  return finalizeStagedImport(user.uid, projectId, staged, fileName, announcedType, durationSeconds);
}

async function probeStoredImportDuration(imported: MontageImport): Promise<number | null> {
  if (imported.kind !== "audio" && imported.kind !== "video") return null;
  const file = adminBucket().file(imported.storagePath);
  const [metadata] = await file.getMetadata();
  const sizeBytes = Number(metadata.size ?? imported.sizeBytes ?? 0);
  if (!(sizeBytes > 0)) return null;
  const end = Math.max(0, Math.min(sizeBytes, MCP_INSPECT_PROBE_BYTES) - 1);
  const [head] = await file.download({ start: 0, end });
  return probeMediaDurationSeconds(new Uint8Array(head), imported.contentType, sizeBytes);
}

/** Enregistre la durée réelle sans toucher updatedAt ni la timeline. */
export async function persistImportDuration(uid: string, projectId: string, importId: string, durationSeconds: number): Promise<void> {
  if (!isUsableDuration(durationSeconds)) return;
  const project = await getProject(uid, projectId);
  const current = project?.imports?.[importId];
  if (!current || isUsableDuration(current.durationSeconds)) return;
  await adminDb()
    .collection("projects")
    .doc(projectId)
    .update(new FieldPath("imports", importId, "durationSeconds"), durationSeconds);
}

export async function ensureImportDuration(uid: string, projectId: string, imported: MontageImport): Promise<number | null> {
  if (isUsableDuration(imported.durationSeconds)) return imported.durationSeconds;
  const duration = await probeStoredImportDuration(imported);
  if (!isUsableDuration(duration)) return imported.durationSeconds;
  await persistImportDuration(uid, projectId, imported.id, duration);
  return duration;
}

const IMPORT_LIBRARY_ID = /^import:([A-Za-z0-9]{1,64}):([A-Za-z0-9]{1,64})$/;

/** Complète les imports historiques sans durée, puis reflète le résultat dans la bibliothèque. */
export async function fillMissingImportDurations(
  uid: string,
  items: { id: string; durationSeconds?: number | null }[],
): Promise<void> {
  const missing = items.filter((item) => IMPORT_LIBRARY_ID.test(item.id) && !isUsableDuration(item.durationSeconds));
  if (missing.length === 0) return;
  const byProject = new Map<string, string[]>();
  for (const item of missing.slice(0, 20)) {
    const match = IMPORT_LIBRARY_ID.exec(item.id);
    if (!match) continue;
    const list = byProject.get(match[1]!) ?? [];
    list.push(match[2]!);
    byProject.set(match[1]!, list);
  }
  const recovered = new Map<string, number>();
  for (const [projectId, importIds] of byProject) {
    const project = await getProject(uid, projectId);
    if (!project) continue;
    const writes: unknown[] = [];
    for (const importId of importIds) {
      const imported = project.imports?.[importId];
      if (!imported) continue;
      if (isUsableDuration(imported.durationSeconds)) {
        recovered.set(`import:${projectId}:${importId}`, imported.durationSeconds);
        continue;
      }
      const duration = await probeStoredImportDuration(imported);
      if (!isUsableDuration(duration)) continue;
      recovered.set(`import:${projectId}:${importId}`, duration);
      writes.push(new FieldPath("imports", importId, "durationSeconds"), duration);
    }
    if (writes.length > 0) {
      await adminDb()
        .collection("projects")
        .doc(projectId)
        .update(...(writes as [FieldPath, number, ...Array<FieldPath | number>]));
    }
  }
  for (const item of items) {
    const duration = recovered.get(item.id);
    if (isUsableDuration(duration)) item.durationSeconds = duration;
  }
}
