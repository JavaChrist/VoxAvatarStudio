const SENSITIVE_KEY = /authorization|bearer|token|secret|api[_-]?key|private[_-]?key|signed|password/i;
const SENSITIVE_VALUE = /authorization|bearer\s+[a-z0-9._~+/-]+=*|token=|X-Goog-|GoogleAccessId|Signature=/i;

export function mcpSafeMeta(value: unknown): unknown {
  if (typeof value === "string") {
    if (SENSITIVE_VALUE.test(value) || /^https?:\/\//i.test(value) || value.length > 500) return "[redacted]";
    return value;
  }
  if (Array.isArray(value)) return value.map(mcpSafeMeta);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        SENSITIVE_KEY.test(key) ? "[redacted]" : mcpSafeMeta(nested),
      ]),
    );
  }
  return value;
}
