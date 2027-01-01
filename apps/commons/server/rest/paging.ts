import { RestError } from "./errors";

// Lists (H7 FR-37): newest first by id, which is unique and grows with time,
// so a page never repeats or skips a row while others are added. The cursor is
// opaque to callers; it only ever narrows a list already limited to one
// workspace, so a cursor from elsewhere reveals nothing.

export type Page<T> = { data: T[]; nextCursor: string | null };

export const encodeCursor = (value: string) => Buffer.from(value, "utf8").toString("base64url");

export function decodeCursor(cursor: string, pattern: RegExp): string {
  const value = Buffer.from(cursor, "base64url").toString("utf8");
  if (!pattern.test(value)) throw new RestError("invalid_request", "Some query parameters are not valid.", { cursor: "Use the nextCursor of the previous page." });
  return value;
}

const ID = /^[a-z0-9]{8,40}$/i;

export function keyset(cursor: string | undefined, order: "asc" | "desc" = "desc"): { id?: { lt: string } | { gt: string } } {
  if (!cursor) return {};
  const id = decodeCursor(cursor, ID);
  return { id: order === "desc" ? { lt: id } : { gt: id } };
}

// rows holds one more than the limit when there is another page.
export function toPage<Row extends { id: string }, T>(rows: readonly Row[], limit: number, view: (row: Row) => T): Page<T> {
  const shown = rows.slice(0, limit);
  return { data: shown.map(view), nextCursor: rows.length > limit ? encodeCursor(shown[shown.length - 1]!.id) : null };
}
