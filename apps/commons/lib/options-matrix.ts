import type { OptionsMatrix } from "@repo/validators/decision";

// Options matrix arithmetic (signature depth FRD, F6, FR-17). The server
// computes totals with this module and never trusts totals from a client.

export type RankedOption = {
  id: string;
  label: string;
  total: number;
  // 1 for the highest total; ties share a rank.
  rank: number;
  // Position as entered, which breaks ties in the order shown.
  index: number;
};

export type MatrixSummary = {
  // Highest total first; equal totals keep entry order.
  ranked: RankedOption[];
  maxTotal: number;
  // The best possible total: every score at 5.
  possibleTotal: number;
  highestOptionId: string | null;
  chosenOptionId: string | null;
  // Chosen over an option with a higher total ("Chosen over a higher total").
  chosenOverHigher: boolean;
};

// The sum of weight times score over every criterion.
export function optionTotal(matrix: Pick<OptionsMatrix, "criteria">, scores: Record<string, number>): number {
  return matrix.criteria.reduce((sum, criterion) => sum + criterion.weight * (scores[criterion.id] ?? 0), 0);
}

export function summarizeMatrix(matrix: OptionsMatrix): MatrixSummary {
  const totals = matrix.options.map((option, index) => ({ id: option.id, label: option.label, total: optionTotal(matrix, option.scores), index }));
  const sorted = [...totals].sort((a, b) => b.total - a.total || a.index - b.index);
  const ranked = sorted.map((option) => ({ ...option, rank: 1 + sorted.filter((other) => other.total > option.total).length }));
  const maxTotal = sorted[0]?.total ?? 0;
  const chosen = matrix.chosenOptionId ? totals.find((option) => option.id === matrix.chosenOptionId) ?? null : null;
  return {
    ranked,
    maxTotal,
    possibleTotal: matrix.criteria.reduce((sum, criterion) => sum + criterion.weight * 5, 0),
    highestOptionId: sorted[0]?.id ?? null,
    chosenOptionId: chosen?.id ?? null,
    chosenOverHigher: Boolean(chosen && chosen.total < maxTotal),
  };
}

// The stored form: one score per criterion and nothing else (JSONB keeps
// its own key order; criteria and options keep theirs as arrays). Input is
// already validated by optionsMatrixSchema.
export function normalizeMatrix(matrix: OptionsMatrix): OptionsMatrix {
  return {
    criteria: matrix.criteria.map(({ id, label, weight }) => ({ id, label, weight })),
    options: matrix.options.map(({ id, label, scores }) => ({
      id,
      label,
      scores: Object.fromEntries(matrix.criteria.map((criterion) => [criterion.id, scores[criterion.id]!])),
    })),
    chosenOptionId: matrix.chosenOptionId,
  };
}

// Reads a stored matrix (Prisma Json) back; null when absent or malformed.
export function readMatrix(value: unknown): OptionsMatrix | null {
  if (!value || typeof value !== "object") return null;
  const matrix = value as Partial<OptionsMatrix>;
  if (!Array.isArray(matrix.criteria) || !Array.isArray(matrix.options)) return null;
  return { criteria: matrix.criteria, options: matrix.options, chosenOptionId: matrix.chosenOptionId ?? null };
}
