import {
  IMPORT_ERROR_LABELS,
  announcedImportKind,
  maxBytesForKind,
  sniffBytesForKind,
  sniffImportContent,
  type ImportContentType,
  type ImportKind,
} from "./imports.ts";

export interface ImportProgress {
  fileName: string;
  percent: number;
  error?: string;
}

async function fileDuration(file: File, kind: "video" | "audio" | "image"): Promise<number | null> {
  if (kind === "image") return null;
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const node = document.createElement(kind);
      node.preload = "metadata";
      node.src = url;
      node.onloadedmetadata = () => {
        const value = Number.isFinite(node.duration) && node.duration > 0 && node.duration !== Infinity ? node.duration : null;
        resolve(value);
      };
      node.onerror = () => resolve(null);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function sniffFile(file: File): Promise<ImportContentType | null> {
  const kindHint = announcedImportKind(file.type);
  const bytes = new Uint8Array(await file.slice(0, sniffBytesForKind(kindHint ?? "video")).arrayBuffer());
  return sniffImportContent(bytes);
}

function putFile(url: string, file: File, contentType: string, onPercent: (percent: number) => void): Promise<"ok" | "upload_failed" | "upload_blocked"> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onPercent(Math.round((event.loaded / event.total) * 90));
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? "ok" : "upload_failed");
    xhr.onerror = () => resolve("upload_blocked");
    xhr.onabort = () => resolve("upload_blocked");
    xhr.send(file);
  });
}

export async function importLocalFiles(
  projectId: string,
  files: FileList | File[],
  onProgress: (rows: ImportProgress[]) => void,
): Promise<{ imported: number; errors: string[]; importIds: string[] }> {
  const list = [...files];
  const rows: ImportProgress[] = list.map((file) => ({ fileName: file.name, percent: 0 }));
  onProgress(rows);
  let imported = 0;
  const errors: string[] = [];
  const importIds: string[] = [];
  for (const [index, file] of list.entries()) {
    const sniffed = await sniffFile(file).catch(() => null);
    const kind: ImportKind | null = sniffed
      ? sniffed.startsWith("video/")
        ? "video"
        : sniffed.startsWith("image/")
          ? "image"
          : "audio"
      : announcedImportKind(file.type);
    if (!kind || !sniffed) {
      rows[index] = { fileName: file.name, percent: 0, error: IMPORT_ERROR_LABELS.file_invalid };
      onProgress([...rows]);
      errors.push(`${file.name} : ${IMPORT_ERROR_LABELS.file_invalid}`);
      continue;
    }
    if (file.size > maxBytesForKind(kind)) {
      rows[index] = { fileName: file.name, percent: 0, error: IMPORT_ERROR_LABELS.file_too_large };
      onProgress([...rows]);
      errors.push(`${file.name} : ${IMPORT_ERROR_LABELS.file_too_large}`);
      continue;
    }
    try {
      const prepared = await fetch(`/api/projects/${projectId}/imports/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: sniffed, size: file.size }),
      });
      if (prepared.status === 401) throw new Error("unauthorized");
      const prep = await prepared.json().catch(() => null);
      if (!prepared.ok || !prep?.url || !prep?.uploadId) {
        throw new Error(typeof prep?.error === "string" ? prep.error : "server_error");
      }
      const put = await putFile(prep.url, file, sniffed, (percent) => {
        rows[index] = { fileName: file.name, percent };
        onProgress([...rows]);
      });
      if (put !== "ok") throw new Error(put);
      const durationSeconds = await fileDuration(file, kind);
      const done = await fetch(`/api/projects/${projectId}/imports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId: prep.uploadId,
          fileName: file.name,
          contentType: sniffed,
          durationSeconds,
        }),
      });
      if (done.status === 401) throw new Error("unauthorized");
      if (!done.ok) {
        const body = await done.json().catch(() => null);
        const code = typeof body?.error === "string" ? body.error : "finalize_failed";
        throw new Error(code === "upload_missing" ? "upload_missing" : code);
      }
      const body = await done.json().catch(() => null);
      const importId = typeof body?.import?.id === "string" ? body.import.id : null;
      if (importId) importIds.push(importId);
      imported += 1;
      rows[index] = { fileName: file.name, percent: 100 };
      onProgress([...rows]);
    } catch (error) {
      const code = error instanceof Error ? error.message : "server_error";
      const message = IMPORT_ERROR_LABELS[code] ?? IMPORT_ERROR_LABELS.server_error;
      rows[index] = { fileName: file.name, percent: 0, error: message };
      onProgress([...rows]);
      errors.push(`${file.name} : ${message}`);
    }
  }
  return { imported, errors, importIds };
}

export interface LocalImport {
  id: string;
  fileName: string;
  contentType: string;
  durationSeconds: number | null;
  objectUrl: string;
  clipTypes: Array<"video" | "image" | "audio">;
}

/** Import local sans réseau : utile pour la démo et les tests de lecture. */
export async function importLocalBlobs(
  projectId: string,
  files: FileList | File[],
  onProgress: (rows: ImportProgress[]) => void,
): Promise<{ imported: number; errors: string[]; local: LocalImport[] }> {
  const list = [...files];
  const rows: ImportProgress[] = list.map((file) => ({ fileName: file.name, percent: 0 }));
  onProgress(rows);
  const local: LocalImport[] = [];
  const errors: string[] = [];
  for (const [index, file] of list.entries()) {
    const sniffed = await sniffFile(file).catch(() => null);
    const kind: ImportKind | null = sniffed
      ? sniffed.startsWith("video/")
        ? "video"
        : sniffed.startsWith("image/")
          ? "image"
          : "audio"
      : announcedImportKind(file.type);
    if (!kind || !sniffed) {
      rows[index] = { fileName: file.name, percent: 0, error: IMPORT_ERROR_LABELS.file_invalid };
      onProgress([...rows]);
      errors.push(`${file.name} : ${IMPORT_ERROR_LABELS.file_invalid}`);
      continue;
    }
    const durationSeconds = await fileDuration(file, kind);
    const id = `import:${projectId}:local-${Date.now().toString(36)}-${index}`;
    local.push({
      id,
      fileName: file.name,
      contentType: sniffed,
      durationSeconds,
      objectUrl: URL.createObjectURL(file),
      clipTypes: [kind],
    });
    rows[index] = { fileName: file.name, percent: 100 };
    onProgress([...rows]);
  }
  return { imported: local.length, errors, local };
}
