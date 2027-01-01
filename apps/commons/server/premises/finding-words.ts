import type { PremiseAnswer } from "@repo/validators/premise";

import { premiseDayText } from "../../lib/premises/words";

// A finding in plain words (Public Premises FR-19): what changed, the old and
// the new value, where to compare them, and what to offer in Confirm. The raw
// values come from a check (A5), so every field is read with care and nothing
// unexpected breaks the screen.

type Values = Record<string, unknown>;
type Input = { checkKind: string | null; target: unknown; before: unknown; observed: unknown; statement: string; sourceUrl: string; foundOn: Date };
export type FindingWords = { whatChanged: string; before: string; observed: string; compareUrl: string | null; suggestion: { changedOn: string; summary: string; sourceUrl: string }; details: Record<string, string> };

const values = (value: unknown): Values => (value && typeof value === "object" && !Array.isArray(value) ? (value as Values) : {});
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : null);
const day = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

export const otherAnswer = (answer: PremiseAnswer): PremiseAnswer => (answer === "HOLDS" ? "NO_LONGER" : "HOLDS");

export function findingWords({ checkKind, target, before, observed, statement, sourceUrl, foundOn }: Input): FindingWords {
  const [at, was, now] = [values(target), values(before), values(observed)];
  const today = foundOn.toISOString().slice(0, 10);
  const details: Record<string, string> = { Check: checkKind ?? "none", Target: JSON.stringify(at), "Last accepted": JSON.stringify(was), Found: JSON.stringify(now) };
  const words = (whatChanged: string, old: string, found: string, summary: string, changedOn = today, compareUrl: string | null = null): FindingWords =>
    ({ whatChanged, before: old, observed: found, compareUrl, suggestion: { changedOn, summary: summary.slice(0, 300), sourceUrl }, details });
  const repo = text(at.repo);

  if (checkKind === "REPO_LICENSE" && repo) {
    const path = text(now.path) ?? text(was.path);
    const named = (value: Values) => { const spdx = text(value.spdx); return spdx && spdx !== "NOASSERTION" ? `GitHub reads it as ${spdx}` : "GitHub names no license"; };
    const compare = REPOSITORY.test(repo) && path ? `https://github.com/${repo}/commits/HEAD/${path.split("/").map(encodeURIComponent).join("/")}` : null;
    return words(`The license file in ${repo} is not the one we last accepted.`, named(was), named(now), `The license file of ${repo} changed.`, today, compare);
  }
  if (checkKind === "END_DATE") {
    const ends = day(was.endsOn) ?? day(at.endsOn);
    const moved = day(now.endsOn);
    if (ends && moved && moved !== ends) {
      return words(`Its end date moved from ${premiseDayText(ends)} to ${premiseDayText(moved)}.`, `Ends on ${premiseDayText(ends)}`, `Ends on ${premiseDayText(moved)}`, `The end date is now ${premiseDayText(moved)}.`, moved < today ? moved : today);
    }
    if (ends) return words(`Its end date, ${premiseDayText(ends)}, has passed.`, `Ends on ${premiseDayText(ends)}`, "That day has passed", `It ended on ${premiseDayText(ends)}, as planned.`, ends < today ? ends : today);
  }
  if (checkKind === "NPM_DEPRECATED" && text(at.package)) {
    const message = text(now.deprecated);
    return words(`npm now marks ${text(at.package)} as deprecated.`, "Not deprecated", message ? `Deprecated: ${message}` : "Deprecated", `${text(at.package)} is deprecated on npm.`);
  }
  if (checkKind === "REPO_ARCHIVED" && repo) {
    return words(`${repo} is now archived on GitHub.`, "Open to changes", "Archived, read only", `Its repository, ${repo}, was archived.`);
  }
  return words("The source is not what we last accepted.", "See the technical details", "See the technical details", `${statement}: this changed.`);
}
