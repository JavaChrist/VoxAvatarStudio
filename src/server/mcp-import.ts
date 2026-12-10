import "server-only";
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { promises as dns } from "node:dns";
import https from "node:https";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { clientOperationId } from "@/features/mcp/concurrency";
import { mcpRequestFingerprint } from "@/features/mcp/idempotency";
import {
  assertSafeImportUrl,
  ImportUrlErrorCode,
  isBlockedIp,
  lookupAllFamilies,
  MCP_IMPORT_MAX_BYTES,
  MCP_IMPORT_MAX_REDIRECTS,
  MCP_IMPORT_USER_AGENT,
  parseImportMediaUrl,
  redirectTarget,
  type LookupFn,
} from "@/features/mcp/import-url";
import { announcedImportKind, sanitizeImportName, sniffImportContent } from "@/features/montage/imports";
import { isStoredId } from "@/features/projects/organization";
import { adminBucket } from "./firebase-admin";
import { abortMcpOperation, claimMcpOperation, completeMcpOperation } from "./mcp-idempotency";
import { mcpIdentity } from "./mcp-context";
import { logMcpCall } from "./mcp-log";
import { finalizeStagedImport, ImportUploadError } from "./imports";
import { getProject } from "./projects";

type ToolJson = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (value: unknown, isError = false): ToolJson => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});

const invalid = (message: string) => json({ error: "invalid_input", message }, true);
const missing = () => json({ error: "not_found" }, true);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const STALE_MCP_IMPORT_MS = 60 * 60 * 1000;
const stagingPrefix = (uid: string) => `tmp-mcp-imports/${uid}/`;

const lookupHost: LookupFn = async (hostname) =>
  lookupAllFamilies(hostname, (host, family) => dns.lookup(host, { all: true, family }));

/** Lookup au moment du connect HTTPS : refuse si une adresse A/AAAA est privée (rebinding). */
function importDispatcher(
  hostname: string,
  _options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string, family: number) => void,
): void {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) {
      callback(error, "", 4);
      return;
    }
    const list: LookupAddress[] = Array.isArray(addresses) ? addresses : [addresses];
    if (list.length === 0 || list.some((record) => isBlockedIp(record.address))) {
      const blocked = new Error("private_address") as NodeJS.ErrnoException;
      blocked.code = "ENOTFOUND";
      callback(blocked, "", 4);
      return;
    }
    const chosen = list[0]!;
    callback(null, chosen.address, chosen.family);
  });
}

async function fetchImport(url: URL, init: RequestInit): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headerBag = new Headers(init.headers);
  const headers: Record<string, string> = {};
  headerBag.forEach((value, key) => {
    headers[key] = value;
  });
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, lookup: importDispatcher, timeout: 45_000 }, (res: IncomingMessage) => {
      const webHeaders = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (typeof value === "string") webHeaders.set(key, value);
        else if (Array.isArray(value)) webHeaders.set(key, value.join(", "));
      }
      if (method === "HEAD") {
        res.resume();
        resolve(new Response(null, { status: res.statusCode ?? 502, headers: webHeaders }));
        return;
      }
      resolve(
        new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
          status: res.statusCode ?? 502,
          headers: webHeaders,
        }),
      );
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new ImportUrlErrorCode("fetch_failed"));
    });
    const signal = init.signal;
    if (signal) {
      if (signal.aborted) {
        req.destroy();
        reject(new ImportUrlErrorCode("fetch_failed"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          req.destroy();
          reject(new ImportUrlErrorCode("fetch_failed"));
        },
        { once: true },
      );
    }
    req.end();
  });
}

/** Supprime les imports MCP abandonnés (jamais finalisés). Échec silencieux. */
export async function cleanupStaleMcpImports(uid: string) {
  try {
    const [files] = await adminBucket().getFiles({ prefix: stagingPrefix(uid) });
    const limit = Date.now() - STALE_MCP_IMPORT_MS;
    await Promise.all(
      files
        .filter((file) => Date.parse(String(file.metadata.timeCreated ?? "")) < limit)
        .map((file) => file.delete({ ignoreNotFound: true }).catch(() => undefined)),
    );
  } catch {
    // Le ménage sera retenté au prochain import.
  }
}

async function withIdempotency(
  tool: string,
  key: string,
  fingerprintPayload: unknown,
  run: () => Promise<ToolJson>,
): Promise<ToolJson> {
  const identity = mcpIdentity();
  const fingerprint = mcpRequestFingerprint(fingerprintPayload);
  const claimInput = {
    uid: identity.uid,
    assistantId: identity.assistantId,
    tool,
    clientOperationId: key,
    fingerprint,
  };
  let claim = await claimMcpOperation(claimInput);
  for (let attempt = 0; attempt < 4 && claim.kind === "in_progress"; attempt += 1) {
    await wait(150);
    claim = await claimMcpOperation(claimInput);
  }
  if (claim.kind === "replay") {
    logMcpCall(identity, tool, { operationId: key, resource: claim.resource, result: "idempotent_replay" });
    return json(claim.result);
  }
  if (claim.kind === "conflict") return json({ error: "idempotency_conflict" }, true);
  if (claim.kind === "forbidden") return missing();
  if (claim.kind === "in_progress") return json({ error: "in_progress" }, true);
  try {
    const result = await run();
    if (result.isError) {
      await abortMcpOperation(claimInput);
      return result;
    }
    const parsed = JSON.parse(result.content[0]?.text ?? "null") as unknown;
    const resource =
      parsed && typeof parsed === "object" && typeof (parsed as { importId?: unknown }).importId === "string"
        ? (parsed as { importId: string }).importId
        : claim.resourceId;
    const completed = await completeMcpOperation({ ...claimInput, resource, result: parsed });
    if (completed.kind === "conflict") return json({ error: "idempotency_conflict" }, true);
    return result;
  } catch (error) {
    await abortMcpOperation(claimInput);
    throw error;
  }
}

async function followGet(start: URL, lookup: LookupFn): Promise<Response> {
  let current = start;
  for (let hop = 0; hop <= MCP_IMPORT_MAX_REDIRECTS; hop += 1) {
    await assertSafeImportUrl(current.href, lookup);
    const response = await fetchImport(current, {
      method: "GET",
      redirect: "manual",
      headers: { "user-agent": MCP_IMPORT_USER_AGENT, accept: "*/*" },
      signal: AbortSignal.timeout(45_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const next = redirectTarget(current, response.headers.get("location"));
      if (!next) throw new ImportUrlErrorCode("redirect_not_allowed");
      current = next;
      continue;
    }
    if (!response.ok) throw new ImportUrlErrorCode("fetch_failed");
    return response;
  }
  throw new ImportUrlErrorCode("redirect_not_allowed");
}

async function writeBodyToStaging(uid: string, response: Response): Promise<string> {
  if (!response.body) throw new ImportUrlErrorCode("fetch_failed");
  const length = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > MCP_IMPORT_MAX_BYTES) throw new ImportUrlErrorCode("file_too_large");
  const stagedPath = `tmp-mcp-imports/${uid}/${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
  const staged = adminBucket().file(stagedPath);
  const stream = staged.createWriteStream({ resumable: false, metadata: { cacheControl: "private, no-store" } });
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MCP_IMPORT_MAX_BYTES) throw new ImportUrlErrorCode("file_too_large");
      if (!stream.write(Buffer.from(value))) {
        await new Promise<void>((resolve, reject) => {
          stream.once("drain", resolve);
          stream.once("error", reject);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      stream.end((error?: Error | null) => (error ? reject(error) : resolve()));
    });
  } catch (error) {
    stream.destroy();
    await staged.delete({ ignoreNotFound: true }).catch(() => undefined);
    throw error;
  }
  if (size <= 0) {
    await staged.delete({ ignoreNotFound: true }).catch(() => undefined);
    throw new ImportUploadError("file_invalid");
  }
  return stagedPath;
}

function fileNameFromUrl(url: URL): string {
  const last = url.pathname.split("/").filter(Boolean).at(-1);
  try {
    return sanitizeImportName(last ? decodeURIComponent(last) : "Média importé");
  } catch {
    return sanitizeImportName("Média importé");
  }
}

/**
 * Télécharge une URL allowlistée vers Storage, 0 USD. Montage du compte MCP seulement.
 */
export async function toolImportMediaFromUrl(input: {
  projectId: string;
  url: string;
  clientOperationId: string;
  durationSeconds?: number;
}): Promise<ToolJson> {
  const identity = mcpIdentity();
  logMcpCall(identity, "import_media_from_url", { projectId: input.projectId, host: parseImportMediaUrl(input.url)?.hostname ?? null });
  const key = clientOperationId(input.clientOperationId);
  if (!isStoredId(input.projectId) || !key) return invalid("projectId or clientOperationId");
  const parsed = parseImportMediaUrl(input.url);
  if (!parsed) return json({ error: "invalid_url" }, true);
  return withIdempotency("import_media_from_url", key, { projectId: input.projectId, url: parsed.href }, async () => {
    const project = await getProject(identity.uid, input.projectId);
    if (!project) return missing();
    if (project.kind !== "montage") return json({ error: "not_montage" }, true);
    await cleanupStaleMcpImports(identity.uid);
    let stagedPath: string | null = null;
    try {
      await assertSafeImportUrl(parsed.href, lookupHost);
      try {
        const head = await fetchImport(parsed, {
          method: "HEAD",
          redirect: "manual",
          headers: { "user-agent": MCP_IMPORT_USER_AGENT },
          signal: AbortSignal.timeout(15_000),
        });
        const announcedLength = Number(head.headers.get("content-length") ?? "");
        if (Number.isFinite(announcedLength) && announcedLength > MCP_IMPORT_MAX_BYTES) {
          throw new ImportUrlErrorCode("file_too_large");
        }
      } catch (error) {
        if (error instanceof ImportUrlErrorCode) throw error;
      }
      const response = await followGet(parsed, lookupHost);
      const headerType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      stagedPath = await writeBodyToStaging(identity.uid, response);
      const staged = adminBucket().file(stagedPath);
      const [head] = await staged.download({ start: 0, end: 15 });
      const sniffed = sniffImportContent(new Uint8Array(head));
      const announced = announcedImportKind(headerType) ? headerType : (sniffed ?? "");
      const imported = await finalizeStagedImport(
        identity.uid,
        input.projectId,
        staged,
        fileNameFromUrl(parsed),
        announced,
        input.durationSeconds,
      );
      stagedPath = null;
      return json({
        importId: imported.id,
        kind: imported.kind,
        fileName: imported.fileName,
        contentType: imported.contentType,
        sizeBytes: imported.sizeBytes,
        durationSeconds: imported.durationSeconds,
      });
    } catch (error) {
      if (stagedPath) {
        await adminBucket().file(stagedPath).delete({ ignoreNotFound: true }).catch(() => undefined);
      }
      if (error instanceof ImportUrlErrorCode) return json({ error: error.code }, true);
      if (error instanceof ImportUploadError) return json({ error: error.code }, true);
      return json({ error: "fetch_failed" }, true);
    }
  });
}
