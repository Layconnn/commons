import type { CheckVerdict } from "@repo/validators/intelligence";

// Which verdicts stop Propose and Finalize (H6 FRD, F7, FR-39), shared by the
// check dialog and the server that applies its choice, so both agree on what
// "Link as conflicts with" links and what "Propose as a replacement" replaces.

export const INTERRUPTING: ReadonlySet<CheckVerdict> = new Set(["CONTRADICTS", "DUPLICATE"]);

// Shown most serious first: contradictions, duplicates, then related.
export const VERDICT_ORDER: Record<CheckVerdict, number> = { CONTRADICTS: 0, DUPLICATE: 1, RELATED: 2, UNRELATED: 3 };

type Verdictish = { verdict: CheckVerdict; candidate: { id: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" } };

export function byVerdict<T extends { verdict: CheckVerdict }>(verdicts: readonly T[]): T[] {
  return verdicts.map((item, index) => ({ item, index }))
    .sort((a, b) => VERDICT_ORDER[a.item.verdict] - VERDICT_ORDER[b.item.verdict] || a.index - b.index)
    .map(({ item }) => item);
}

// The verdicts the dialog shows, most serious first.
export function interruptingVerdicts<T extends Verdictish>(verdicts: readonly T[]): T[] {
  return byVerdict(verdicts.filter((item) => INTERRUPTING.has(item.verdict)));
}

// "Propose as a replacement" (finalize only) supersedes the first decided
// decision the dialog names; null when none is decided.
export function replaceTarget<T extends Verdictish>(verdicts: readonly T[]): T | null {
  return interruptingVerdicts(verdicts).find((item) => item.candidate.status === "DECIDED") ?? null;
}
