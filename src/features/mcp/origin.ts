/** Origines HTTP acceptées pour le transport MCP (anti DNS rebinding). */

export function parseAllowedOrigins(raw: string | undefined, extras: string[]): string[] {
  const fromEnv = (raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return [...new Set([...fromEnv, ...extras.filter(Boolean)])];
}

/**
 * Absent : client natif (Cursor, Claude Code). Présent : doit être le serveur lui-même ou une origine listée.
 */
export function mcpOriginAllowed(origin: string | null, allowed: readonly string[], requestOrigin: string): boolean {
  if (!origin) return true;
  if (origin === requestOrigin) return true;
  return allowed.includes(origin);
}
