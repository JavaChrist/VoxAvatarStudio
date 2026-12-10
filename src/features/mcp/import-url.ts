import { isIP } from "node:net";

/** Hôtes HTTPS autorisés pour import_media_from_url. Pas de variable d'environnement. */
export const MCP_IMPORT_HOSTS = ["javachrist.fr", "www.javachrist.fr"] as const;

/** Plafond MCP (mémoire + 60 s). Au-delà : PUT Studio. */
export const MCP_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const MCP_IMPORT_MAX_REDIRECTS = 2;
export const MCP_IMPORT_USER_AGENT = "VoxAvatarStudio-MCP/1.0 (import_media_from_url)";

export type ImportUrlError =
  | "invalid_url"
  | "host_not_allowed"
  | "private_address"
  | "redirect_not_allowed"
  | "file_too_large"
  | "fetch_failed";

export class ImportUrlErrorCode extends Error {
  readonly code: ImportUrlError;
  constructor(code: ImportUrlError) {
    super(code);
    this.code = code;
  }
}

export function isBlockedIp(address: string): boolean {
  const ip = address.trim().toLowerCase();
  if (ip.includes(":")) {
    const mapped = ip.startsWith("::ffff:") ? ip.slice(7) : null;
    if (mapped && isBlockedIp(mapped)) return true;
    if (ip === "::1" || ip === "::") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (ip.startsWith("fe80:")) return true;
    if (ip.startsWith("ff")) return true;
    return false;
  }
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a !== undefined && a >= 224) return true;
  return false;
}

export function parseImportMediaUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || isIP(host) !== 0) return null;
  return parsed;
}

export function importHostAllowed(hostname: string): boolean {
  return (MCP_IMPORT_HOSTS as readonly string[]).includes(hostname.toLowerCase());
}

export type LookupFn = (hostname: string) => Promise<{ address: string }[]>;
export type FamilyLookupFn = (hostname: string, family: 4 | 6) => Promise<{ address: string }[]>;

/** A et AAAA : une seule famille privée suffit à refuser (rebinding). */
export async function lookupAllFamilies(hostname: string, lookupFamily: FamilyLookupFn): Promise<{ address: string }[]> {
  const [v4, v6] = await Promise.all([
    lookupFamily(hostname, 4).catch(() => [] as { address: string }[]),
    lookupFamily(hostname, 6).catch(() => [] as { address: string }[]),
  ]);
  return [...v4, ...v6];
}

export function assertPublicAddresses(records: { address: string }[]): void {
  if (records.length === 0 || records.some((record) => isBlockedIp(record.address))) {
    throw new ImportUrlErrorCode("private_address");
  }
}

export async function assertSafeImportUrl(raw: unknown, lookup: LookupFn): Promise<URL> {
  const parsed = parseImportMediaUrl(raw);
  if (!parsed) throw new ImportUrlErrorCode("invalid_url");
  if (!importHostAllowed(parsed.hostname)) throw new ImportUrlErrorCode("host_not_allowed");
  assertPublicAddresses(await lookup(parsed.hostname));
  return parsed;
}

export function redirectTarget(current: URL, location: string | null): URL | null {
  if (!location) return null;
  try {
    return new URL(location, current);
  } catch {
    return null;
  }
}
