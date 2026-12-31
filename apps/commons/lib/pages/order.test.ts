import { describe, expect, it } from "vitest";

import { comparePositions, positionAfterLast, positionBetween, positionsBetween, POSITION_DIGITS } from "./order";

// Positions among siblings (knowledge TDD, test plan; FR-3).

describe("positions", () => {
  it("makes keys between neighbours, before the first and after the last", () => {
    const first = positionBetween(null, null);
    const after = positionBetween(first, null);
    const between = positionBetween(first, after);
    const before = positionBetween(null, first);
    expect([before, first, between, after].sort(comparePositions)).toEqual([before, first, between, after]);
  });

  it("uses digits only, so PostgreSQL sorts them the same under any collation", () => {
    let keys = positionsBetween(null, null, 5);
    for (let index = 0; index < 30; index += 1) keys = [keys[0]!, positionBetween(keys[0], keys[1]), ...keys.slice(1)];
    for (const key of keys) expect([...key].every((char) => POSITION_DIGITS.includes(char))).toBe(true);
    expect([...keys].sort(comparePositions)).toEqual(keys);
  });

  it("appends after the last of a list in any order", () => {
    const keys = positionsBetween(null, null, 3);
    const next = positionAfterLast([keys[2]!, keys[0]!, keys[1]!]);
    expect(comparePositions(next, keys[2]!)).toBe(1);
    expect(positionAfterLast([])).toBe(positionBetween(null, null));
  });
});
