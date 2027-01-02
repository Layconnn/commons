import { describe, expect, it } from "vitest";

import { optionsMatrixSchema, type OptionsMatrix } from "@repo/validators/decision";

import { normalizeMatrix, optionTotal, readMatrix, summarizeMatrix } from "./options-matrix";

// Options matrix (signature depth FRD, F6, FR-17).
const matrix: OptionsMatrix = {
  criteria: [{ id: "cost", label: "Cost", weight: 3 }, { id: "speed", label: "Speed", weight: 1 }],
  options: [
    { id: "a", label: "Postgres", scores: { cost: 4, speed: 3 } },
    { id: "b", label: "MySQL", scores: { speed: 5, cost: 4 } },
    { id: "c", label: "Mongo", scores: { cost: 2, speed: 5 } },
  ],
  chosenOptionId: "a",
};

describe("options matrix", () => {
  it("totals are the sum of weight times score", () => {
    expect(optionTotal(matrix, matrix.options[0]!.scores)).toBe(15);
    expect(optionTotal(matrix, matrix.options[2]!.scores)).toBe(11);
  });

  it("ranks by total, ties by entry order, and flags a choice over a higher total", () => {
    const tied = { ...matrix, options: [matrix.options[2]!, { id: "d", label: "Dynamo", scores: { cost: 2, speed: 5 } }, matrix.options[1]!] };
    const summary = summarizeMatrix({ ...tied, chosenOptionId: "c" });
    expect(summary.ranked.map((option) => [option.id, option.total, option.rank])).toEqual([["b", 17, 1], ["c", 11, 2], ["d", 11, 2]]);
    expect(summary.highestOptionId).toBe("b");
    expect(summary.chosenOverHigher).toBe(true);
    expect(summary.possibleTotal).toBe(20);
    expect(summarizeMatrix({ ...matrix, chosenOptionId: "b" }).chosenOverHigher).toBe(false);
    expect(summarizeMatrix({ ...matrix, chosenOptionId: null }).chosenOptionId).toBeNull();
  });

  it("refuses values outside the ranges and incomplete scores", () => {
    expect(optionsMatrixSchema.safeParse(matrix).success).toBe(true);
    expect(optionsMatrixSchema.safeParse({ ...matrix, options: [matrix.options[0]] }).success).toBe(false);
    expect(optionsMatrixSchema.safeParse({ ...matrix, criteria: [{ ...matrix.criteria[0], weight: 6 }, matrix.criteria[1]] }).success).toBe(false);
    expect(optionsMatrixSchema.safeParse({ ...matrix, options: [{ ...matrix.options[0], scores: { cost: 0, speed: 3 } }, matrix.options[1]] }).success).toBe(false);
    expect(optionsMatrixSchema.safeParse({ ...matrix, options: [{ ...matrix.options[0], scores: { cost: 4 } }, matrix.options[1]] }).success).toBe(false);
    expect(optionsMatrixSchema.safeParse({ ...matrix, chosenOptionId: "zzz" }).success).toBe(false);
    expect(optionsMatrixSchema.safeParse({ ...matrix, total: 99 }).success).toBe(false);
    const nine = Array.from({ length: 9 }, (_, index) => ({ id: `o${index}`, label: `Option ${index}`, scores: { cost: 1, speed: 1 } }));
    expect(optionsMatrixSchema.safeParse({ ...matrix, options: nine, chosenOptionId: null }).success).toBe(false);
  });

  it("stores scores in criterion order and reads stored JSON back", () => {
    expect(Object.keys(normalizeMatrix(matrix).options[1]!.scores)).toEqual(["cost", "speed"]);
    expect(readMatrix(normalizeMatrix(matrix))?.options).toHaveLength(3);
    expect(readMatrix(null)).toBeNull();
    expect(readMatrix({ criteria: "nope" })).toBeNull();
  });
});
