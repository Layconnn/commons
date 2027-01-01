// Geometry of the bridge (arch redesign TDD, "The bridge"). Pure: no DOM and no
// React. Lengths are fractions of `p`, the distance between two neighbouring
// piers, so one drawing serves every width.
//
// The browser does the measuring: arches.module.css picks a number of piers per
// row with container queries and multiplies by `p`. The component writes what
// it needs for each choice, so the drawing is right in the first HTML, without
// JavaScript and without a layout shift. layout.test.ts holds the two together.

export type PierState = "HOLDS" | "GAVE_WAY";

/** Width of a pier's face. */
export const PIER = 0.4667;
/** From a pier's left edge to its middle, where an arch starts or ends. */
export const HALF_PIER = PIER / 2;
/** Height of an arch, which is also how far down its piers start. */
export const ARCH = 0.6333;
/** Height of the flat beam over a pier that stands alone. */
export const BEAM = 0.2133;
/** Left edge of a pier that stands alone, so the beam overhangs both sides. */
export const LONE_PIER = 0.5;

export const MAX_PITCH = 248;
export const MAX_PER_ROW = 4;
const MIN_PITCH = 190;
/** The numbers of piers per row the drawing uses. One per row is always the plain list. */
export const PER_ROW = [2, 3, 4] as const;
export type PerRow = (typeof PER_ROW)[number];
/** Narrower columns get the plain list: a phone at 360 px draws, 400% zoom lists. */
export const LIST_BELOW = 300;

export function piersPerRow(width: number) {
  return Math.min(MAX_PER_ROW, Math.max(1, Math.floor(width / MIN_PITCH + (1 - PIER))));
}

/** Rows as even as they can be, longer rows first: 5 is 3 and 2, 10 is 4, 3 and 3. */
export function rowSizes(count: number, perRow: number) {
  if (count <= 0) return [];
  const rows = Math.ceil(count / perRow);
  const short = Math.floor(count / rows);
  const long = count % rows;
  return Array.from({ length: rows }, (_, row) => short + (row < long ? 1 : 0));
}

/** The distance between piers, for a column and the longest row in it. */
export function pitch(width: number, longestRow: number) {
  return Math.min(MAX_PITCH, width / (Math.max(longestRow, 2) - 1 + PIER));
}

export type Place = {
  row: number;
  /** Left edge of the pier, in pitches. */
  x: number;
  /** Height above the pier, in pitches: an arch, or a beam when it stands alone. */
  head: number;
  first: boolean;
  last: boolean;
  alone: boolean;
};

export function placePiers(count: number, perRow: number): Place[] {
  return rowSizes(count, perRow).flatMap((size, row) => Array.from({ length: size }, (_, column) => ({
    row,
    x: size === 1 ? LONE_PIER : column,
    head: size === 1 ? BEAM : ARCH,
    first: column === 0,
    last: column === size - 1,
    alone: size === 1,
  })));
}

/** How an arch rests: level, down at one end, or down at both. */
export type Rest = "level" | "left" | "right" | "both";

export function restOf(left: PierState, right: PierState): Rest {
  if (left === "GAVE_WAY") return right === "GAVE_WAY" ? "both" : "left";
  return right === "GAVE_WAY" ? "right" : "level";
}

/**
 * Where the words on the top row go, in arches counted from the left. The title
 * runs over every level arch from the left, and over the first alone once that
 * has moved. The second text takes the last arch, or shares the only one.
 */
export function topRowText(rests: Rest[], hasBand: boolean) {
  if (!rests.length) return { titleArches: 0, bandArch: null };
  const own = hasBand && rests.length > 1;
  const open = own ? rests.slice(0, -1) : rests;
  const moved = open.findIndex((rest) => rest !== "level");
  return { titleArches: Math.max(1, moved === -1 ? open.length : moved), bandArch: own ? rests.length - 1 : null };
}

/** The landing page's bridge: one row that runs off both edges. */
export const HERO_SHOWN = [2, 3, 5] as const;
export type HeroShown = (typeof HERO_SHOWN)[number];

/** Which piers fit when at most `shown` do: the middle ones, an odd one out on the right. */
export function middlePiers(count: number, shown: number) {
  const size = Math.min(count, shown);
  return { start: Math.floor((count - size) / 2), size };
}
