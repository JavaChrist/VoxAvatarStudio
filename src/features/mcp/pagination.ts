export const MCP_PAGE_DEFAULT = 20;
export const MCP_PAGE_MAX = 50;

export type Page<T> = { items: T[]; nextCursor: string | null; total: number };

export function parsePageLimit(limit: number | undefined): number {
  if (limit === undefined) return MCP_PAGE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1) return -1;
  return Math.min(limit, MCP_PAGE_MAX);
}

export function parsePageOffset(cursor: string | undefined): number {
  if (cursor === undefined || cursor === "") return 0;
  if (!/^\d{1,8}$/.test(cursor)) return -1;
  return Number(cursor);
}

export function paginate<T>(items: readonly T[], limit: number | undefined, cursor: string | undefined): Page<T> | { error: "invalid_page" } {
  const size = parsePageLimit(limit);
  const offset = parsePageOffset(cursor);
  if (size < 1 || offset < 0) return { error: "invalid_page" };
  const slice = items.slice(offset, offset + size);
  const next = offset + size < items.length ? String(offset + size) : null;
  return { items: slice, nextCursor: next, total: items.length };
}
