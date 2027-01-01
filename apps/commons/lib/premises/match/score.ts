import type { Entry } from "./text";
import { matchText } from "./text";

/** Precision and recall of the matching on labelled sentences. Used by the tests. */
export function score(rows: { text: string; expect: number | null }[], entries: Entry[]) {
  const ended = entries.filter((entry) => entry.answer === "NO_LONGER");
  const wrong: { text: string; expect: number | null; got: number[] }[] = [];
  let right = 0;
  let falseHits = 0;
  let missed = 0;
  for (const { text, expect } of rows) {
    const got = matchText("outcome", text, ended).map((hit) => hit.number);
    const found = expect !== null && got.includes(expect);
    const extra = got.filter((number) => number !== expect).length;
    if (found) right++;
    if (expect !== null && !found) missed++;
    falseHits += extra;
    if (extra || (expect !== null && !found)) wrong.push({ text, expect, got });
  }
  return { right, falseHits, missed, precision: right / (right + falseHits || 1), recall: right / (right + missed || 1), wrong };
}
