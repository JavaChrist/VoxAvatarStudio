import { TRUSTED_OAUTH_HOSTS } from "./config.ts";

export function loopbackPath(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:") return null;
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
    if (url.username || url.password) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

export function trustedHttps(url: URL): boolean {
  return url.protocol === "https:" && TRUSTED_OAUTH_HOSTS.has(url.hostname) && !url.port && !url.username && !url.password;
}

export function safeRedirect(value: string): boolean {
  if (loopbackPath(value) !== null) return true;
  try {
    return trustedHttps(new URL(value));
  } catch {
    return false;
  }
}

export function redirectAllowed(registered: readonly string[], actual: string): boolean {
  if (registered.includes(actual)) return true;
  const actualPath = loopbackPath(actual);
  if (!actualPath) return false;
  return registered.some((item) => loopbackPath(item) === actualPath);
}

export function hostOf(value: string | undefined): string {
  try {
    return value ? new URL(value).host : "";
  } catch {
    return "";
  }
}
