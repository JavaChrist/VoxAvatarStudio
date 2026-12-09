/** Conflit si la version lue ne correspond pas à celle attendue. */
export function isVersionConflict(actual: string, expected: string): boolean {
  return actual !== expected;
}

export function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length >= 10 && Number.isFinite(Date.parse(value));
}

export function clientOperationId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(trimmed)) return null;
  return trimmed;
}
