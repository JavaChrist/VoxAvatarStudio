import { announcedImportKind, IMPORT_ERROR_LABELS, maxBytesForKind } from "./imports.ts";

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

export async function importLocalFiles(
  projectId: string,
  files: FileList | File[],
  onProgress: (rows: ImportProgress[]) => void,
): Promise<{ imported: number; errors: string[] }> {
  const list = [...files];
  const rows: ImportProgress[] = list.map((file) => ({ fileName: file.name, percent: 0 }));
  onProgress(rows);
  let imported = 0;
  const errors: string[] = [];
  for (const [index, file] of list.entries()) {
    const kind = announcedImportKind(file.type);
    if (!kind) {
      rows[index] = { fileName: file.name, percent: 0, error: IMPORT_ERROR_LABELS.file_invalid };
      onProgress([...rows]);
      errors.push(`${file.name} : type refusé`);
      continue;
    }
    if (file.size > maxBytesForKind(kind)) {
      rows[index] = { fileName: file.name, percent: 0, error: IMPORT_ERROR_LABELS.file_too_large };
      onProgress([...rows]);
      errors.push(`${file.name} : trop lourd`);
      continue;
    }
    try {
      const prepared = await fetch(`/api/projects/${projectId}/imports/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: file.type, size: file.size }),
      });
      const prep = await prepared.json().catch(() => null);
      if (!prepared.ok || !prep?.url || !prep?.uploadId) {
        throw new Error(typeof prep?.error === "string" ? prep.error : "server_error");
      }
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", prep.url);
        xhr.setRequestHeader("Content-Type", file.type);
        xhr.upload.onprogress = (event) => {
          if (!event.lengthComputable) return;
          rows[index] = { fileName: file.name, percent: Math.round((event.loaded / event.total) * 90) };
          onProgress([...rows]);
        };
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("upload_missing")));
        xhr.onerror = () => reject(new Error("upload_missing"));
        xhr.send(file);
      });
      const durationSeconds = await fileDuration(file, kind);
      const done = await fetch(`/api/projects/${projectId}/imports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId: prep.uploadId,
          fileName: file.name,
          contentType: file.type,
          durationSeconds,
        }),
      });
      if (!done.ok) {
        const body = await done.json().catch(() => null);
        throw new Error(typeof body?.error === "string" ? body.error : "server_error");
      }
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
  return { imported, errors };
}
