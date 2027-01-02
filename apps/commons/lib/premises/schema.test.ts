import { describe, expect, it } from "vitest";
import { premiseProblems, type PremiseFile } from "./schema";

const source = "https://example.com/schedule";
const today = "2027-01-01";

const ended: PremiseFile = {
  number: 7, statement: "Tool 1 is supported", answer: "NO_LONGER", changedOn: "2026-04-30", kind: "END_OF_SUPPORT",
  notice: "Tool 1 is no longer supported", why: "Updates matter.", holdsWhen: null, ifYouReliedOnIt: "Move to Tool 2.", instead: null,
  history: [{ on: "2026-04-30", text: "Support ends.", sourceUrl: source, answer: "NO_LONGER" }],
  sourceUrl: source, sourceName: "Tool", evidence: [{ type: "SCHEDULE", quote: "Tool 1: 2026-04-30", url: source }],
  match: { names: ["tool"], version: "1" },
  examples: { match: ["Use Tool 1.", "Run Tool 1.", "Keep Tool 1."], noMatch: ["Use Tool 2.", "We replaced Tool 1.", "Tool 1 or later."] },
  repository: null, check: null, review: { writtenBy: "one agent", verifiedBy: "another agent", verifiedOn: today },
};
const holds: PremiseFile = {
  ...ended, answer: "HOLDS", changedOn: undefined, history: [{ on: "2026-01", text: "Support starts.", sourceUrl: source }],
  check: { kind: "END_DATE", endsOn: "2027-01-01" },
};
const problems = (content: unknown, name = "P-0007.json", numbers: Record<string, string | null> = { 7: ended.statement }) =>
  premiseProblems([{ name, content }], numbers, today);

describe("premiseProblems", () => {
  it("accepts an ended premise, one that holds on its last day, and a number held back", () => {
    expect(problems(ended)).toEqual([]);
    expect(problems(holds)).toEqual([]);
    expect(problems(ended, "P-0007.json", { 7: ended.statement, 8: null })).toEqual([]);
  });

  it("refuses a wrong name, and a duplicate, changed, unlisted or removed number", () => {
    expect(problems(ended, "P-0008.json")).toEqual(["P-0008.json: the name must be P-0007.json"]);
    expect(premiseProblems([{ name: "P-0007.json", content: ended }, { name: "P-7.json", content: ended }], { 7: ended.statement }, today).join()).toMatch(/already used by P-0007\.json/);
    expect(problems({ ...ended, statement: "Tool 1 is free" }).join()).toMatch(/A new statement needs a new number/);
    expect(problems(ended, "P-0007.json", {}).join()).toMatch(/add number 7/);
    expect(premiseProblems([], { 7: ended.statement }, today).join()).toMatch(/P-0007 has no file/);
  });

  it.each<[string, unknown, RegExp]>([
    ["no source", { ...ended, sourceUrl: undefined }, /sourceUrl/],
    ["a source that is not https", { ...ended, sourceUrl: "http://example.com/schedule" }, /sourceUrl/],
    ["a script as a source", { ...ended, sourceUrl: "javascript:alert(1)" }, /sourceUrl/],
    ["no evidence", { ...ended, evidence: [] }, /evidence/],
    ["evidence from elsewhere only", { ...ended, evidence: [{ type: "SCHEDULE", quote: "x", url: "https://example.org/" }] }, /Quote the source itself/],
    ["holds without a check", { ...holds, check: null }, /needs a check/],
    ["ended with a check", { ...ended, check: holds.check }, /has no check/],
    ["holds after its end date", { ...holds, check: { kind: "END_DATE", endsOn: "2026-12-31" } }, /has passed/],
    ["neither a day nor knownBy", { ...ended, changedOn: undefined }, /else knownBy/],
    ["both a day and knownBy", { ...ended, knownBy: today }, /else knownBy/],
    ["a day that does not exist", { ...ended, changedOn: "2026-02-30" }, /Not a real day/],
    ["a day in the future", { ...ended, changedOn: "2027-01-02", history: [{ ...ended.history[0], on: "2027-01-02" }] }, /in the future/],
    ["a change that history leaves out", { ...ended, history: [{ on: "2026-04-29", text: "x", sourceUrl: source }] }, /needs an entry/],
    ["history that ends on the other answer", { ...ended, history: [{ ...ended.history[0], answer: "HOLDS" }] }, /must be today's answer/],
    ["history out of order", { ...ended, history: [ended.history[0], { on: "2020-01-01", text: "x", sourceUrl: source }] }, /oldest entry first/],
    ["the same writer and verifier", { ...ended, review: { ...ended.review, verifiedBy: "One agent" } }, /Someone else must verify/],
    ["retired on an archive alone", { ...ended, kind: "RETIRED", evidence: [{ ...ended.evidence[0], type: "ARCHIVED" }] }, /archived repository alone/],
    ["a license without a claim", { ...ended, kind: "LICENSE" }, /states the license/],
    ["nothing to match", { ...ended, match: { version: "1" } }, /name or an identifier/],
    ["two sentences that must match", { ...ended, examples: { ...ended.examples, match: ["a", "b"] } }, /examples\.match/],
    ["two sentences that must not", { ...ended, examples: { ...ended.examples, noMatch: ["a", "b"] } }, /examples\.noMatch/],
    ["an unknown field", { ...ended, confirmedBy: "someone" }, /confirmedBy/],
  ])("refuses %s", (_, content, message) => {
    expect(problems(content).join("\n")).toMatch(message);
  });

  it("keeps every turn of a fact that changed back", () => {
    const turns = [["2021-02-02", "NO_LONGER"], ["2024-09-13", "HOLDS"]].map(([on, answer]) => ({ on, answer, text: "It turned.", sourceUrl: source }));
    expect(problems({ ...holds, changedOn: "2024-09-13", history: turns })).toEqual([]);
    expect(problems({ ...holds, changedOn: "2024-09-13", history: [...turns].map((turn) => ({ ...turn, answer: "HOLDS" })) }).join()).toMatch(/same answer/);
  });
});
