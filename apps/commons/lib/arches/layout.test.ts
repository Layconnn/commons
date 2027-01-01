import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ARCH, BEAM, LIST_BELOW, middlePiers, PER_ROW, PIER, piersPerRow, pitch, placePiers, restOf, rowSizes, topRowText } from "./layout";

const counts = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe("the bridge's layout", () => {
  it("fits two piers at 280 and 320 px and never more than four", () => {
    expect([100, 280, 320, 742, 1200].map(piersPerRow)).toEqual([1, 2, 2, 4, 4]);
  });

  it("keeps rows even, longer rows first", () => {
    expect(counts.map((count) => rowSizes(count, 4))).toEqual([[], [1], [2], [3], [4], [3, 2], [3, 3], [4, 3], [4, 4], [3, 3, 3], [4, 3, 3]]);
    expect(rowSizes(5, 2)).toEqual([2, 2, 1]);
    expect(rowSizes(10, 3)).toEqual([3, 3, 2, 2]);
  });

  it("uses the mock-up's 248 px where there is room and shrinks where there is not", () => {
    expect(pitch(742, 3)).toBe(248);
    expect(pitch(1200, 4)).toBe(248);
    expect(Math.round(pitch(320, 2))).toBe(218);
  });

  it.each([280, 320, 742, 1200])("places every pier in order inside a column of %i px", (width) => {
    for (const count of counts) {
      const perRow = piersPerRow(width);
      const places = placePiers(count, perRow);
      const p = pitch(width, rowSizes(count, perRow)[0] ?? 0);
      expect(places).toHaveLength(count);
      for (const [index, place] of places.entries()) {
        expect((place.x + PIER) * p).toBeLessThanOrEqual(width + 0.001);
        const before = places[index - 1];
        if (before) expect(place.row > before.row || place.x === before.x + 1).toBe(true);
        expect(place.head).toBe(place.first && place.last ? BEAM : ARCH);
      }
    }
  });

  it("turns an arch about the end that still stands", () => {
    expect(restOf("HOLDS", "HOLDS")).toBe("level");
    expect(restOf("GAVE_WAY", "HOLDS")).toBe("left");
    expect(restOf("HOLDS", "GAVE_WAY")).toBe("right");
    expect(restOf("GAVE_WAY", "GAVE_WAY")).toBe("both");
  });

  it("runs the title over level arches and leaves the last one to the second text", () => {
    expect(topRowText([], true)).toEqual({ titleArches: 0, bandArch: null });
    expect(topRowText(["level", "level", "level"], false)).toEqual({ titleArches: 3, bandArch: null });
    expect(topRowText(["level", "level", "left"], true)).toEqual({ titleArches: 2, bandArch: 2 });
    expect(topRowText(["left", "level", "level"], true)).toEqual({ titleArches: 1, bandArch: 2 });
    expect(topRowText(["right", "left"], false)).toEqual({ titleArches: 1, bandArch: null });
    expect(topRowText(["level"], true)).toEqual({ titleArches: 1, bandArch: null });
  });

  it("keeps the middle piers of the landing page's bridge", () => {
    expect(middlePiers(5, 5)).toEqual({ start: 0, size: 5 });
    expect(middlePiers(5, 3)).toEqual({ start: 1, size: 3 });
    expect(middlePiers(5, 2)).toEqual({ start: 1, size: 2 });
    expect(middlePiers(3, 5)).toEqual({ start: 0, size: 3 });
  });
});

describe("the style sheet", () => {
  const css = readFileSync("components/arches/arches.module.css", "utf8");

  it("changes the number of piers a row where the layout does", () => {
    for (const perRow of PER_ROW) {
      const query = css.match(new RegExp(`At most ${perRow} piers a row\\. \\*/\\s*@container bridge \\(([^)]+)\\)`))?.[1] ?? "";
      const edges = (query.match(/[\d.]+(?=px)/g) ?? []).map(Number);
      expect(piersPerRow(edges[0]! + 0.1)).toBe(perRow);
      if (edges[1]) expect(piersPerRow(edges[1] - 0.1)).toBe(perRow);
      else expect(perRow).toBe(4);
    }
    expect(css).toContain(`At most 2 piers a row. */\n    @container bridge (${LIST_BELOW}px <= width`);
  });

  it("keeps the record's drawing on its ground: a row's last pier has no dark side", () => {
    for (const perRow of PER_ROW) expect(css).toContain(`.record .item[data-per-${perRow}~="last"]:not([data-per-${perRow}~="alone"]) .side,`);
  });

  it("gives its own colours enough contrast", () => {
    const value = (name: string) => css.match(new RegExp(`--${name}: (?:var\\([^,]+, )?(#[0-9a-f]{6})`))![1]!;
    const light = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
      .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index]!, 0);
    const ratio = (one: string, two: string) => {
      const [high, low] = [light(value(one)), light(value(two))].sort((a, b) => b - a) as [number, number];
      return (high + 0.05) / (low + 0.05);
    };
    for (const [words, behind] of [["ink", "card"], ["ink", "cream"], ["ink", "broken"], ["broken-words", "card"], ["holding-words", "card"]] as const) {
      expect(ratio(words, behind), `${words} on ${behind}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
