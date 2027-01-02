import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

// Positions among siblings, rows and views (knowledge TDD, "Shared modules";
// FR-3, FR-46, FR-50): fractional keys, so a move rewrites one row.
//
// Keys use decimal digits only ("50", "505", "51"). Letter keys sort by byte
// in JavaScript but by the database collation in PostgreSQL, where "a" and
// "B" may compare the other way; digit-only keys sort the same everywhere.
export const POSITION_DIGITS = "0123456789";

// A key between two neighbours (null: the start or the end).
export function positionBetween(before: string | null | undefined, after: string | null | undefined): string {
  return generateKeyBetween(before ?? null, after ?? null, POSITION_DIGITS);
}

// n keys in order between two neighbours.
export function positionsBetween(before: string | null | undefined, after: string | null | undefined, n: number): string[] {
  return generateNKeysBetween(before ?? null, after ?? null, n, POSITION_DIGITS);
}

// The key after the last of these (an append).
export function positionAfterLast(positions: readonly string[]): string {
  const last = [...positions].sort(comparePositions).at(-1) ?? null;
  return positionBetween(last, null);
}

// Byte order, the order positions are generated in.
export function comparePositions(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
