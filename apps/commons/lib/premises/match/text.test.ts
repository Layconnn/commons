// @vitest-environment node
import { describe, expect, it } from "vitest";
import blindOne from "./fixtures/sentences-blind-1.json";
import blindTwo from "./fixtures/sentences-blind-2.json";
import { FIXTURE_ENTRIES } from "./fixtures/entries";
import { FALSE_HITS } from "./fixtures/false-hits";
import { SENTENCES } from "./fixtures/sentences";
import { score } from "./score";
import { type Entry, isReadField, MATCH_TEXT_MAX, matchText } from "./text";

const numbers = (text: string, field = "reason", entries: Entry[] = FIXTURE_ENTRIES) => matchText(field, text, entries).map((hit) => hit.number);

describe("labelled sentences", () => {
  it.each(SENTENCES.filter((row) => !row.known))("$group: $text", ({ text, expect: number }) => {
    expect(numbers(text, "outcome")).toEqual(number === null ? [] : [number]);
  });

  it("knows which of them it gets wrong", () => {
    const { wrong } = score(SENTENCES, FIXTURE_ENTRIES);
    expect(wrong.map((row) => row.text).sort()).toEqual(SENTENCES.filter((row) => row.known).map((row) => row.text).sort());
  });

  // Two sets of 100, each written by an author who had not seen the rules.
  // On the day each was first run: set 1, precision 0.76 and recall 0.58; then
  // the rules were changed for the kinds of mistake it showed; set 2, precision
  // 0.86 and recall 0.62. Set 2 is the honest measure of sentences we have not
  // seen. Its mistakes led to small changes as well, so both sets now only
  // hold the line. Use a new set to measure again.
  it.each([["first", blindOne], ["second", blindTwo]])("keeps its precision on the %s blind set", (_name, rows) => {
    const result = score(rows, FIXTURE_ENTRIES);
    expect(result.precision).toBeGreaterThanOrEqual(0.9);
    expect(result.recall).toBeGreaterThanOrEqual(0.6);
  });
});

describe("the 29 false hits of the repository test, as sentences", () => {
  it("has all of them", () => expect(FALSE_HITS).toHaveLength(29));
  it.each(FALSE_HITS)("$rule: $text", ({ text, match, kind, right }) => {
    const entries: Entry[] = match ? [{ ...FIXTURE_ENTRIES[0], number: 900, kind: kind ?? "RETIRED", match }] : [];
    expect(numbers(text, "reason", [...FIXTURE_ENTRIES, ...entries])).toEqual(right ? [right] : []);
  });
});

describe("fields and answers", () => {
  it("reads the fields that state the choice, and no others", () => {
    for (const field of ["reason", "reasons.3.text", "title", "question", "outcome", "rationale", "consequences", "summary", "proposal", "bet", "rule", "fix", "prevention"]) {
      expect(numbers("We run Node 20.", field)).toEqual([60]);
    }
    for (const field of ["alternatives", "drawbacks", "openQuestions", "context", "problem", "motivation", "impact", "cause", "scope", "exceptions", "successMetric", "followUp", "reasoning", "constructor", ""]) {
      expect(isReadField(field)).toBe(false);
      expect(numbers("We run Node 20.", field)).toEqual([]);
    }
  });

  it("offers a premise that holds beside a reason only", () => {
    expect(numbers("We run Node 24.", "reason")).toEqual([52]);
    expect(numbers("We run Node 24.", "outcome")).toEqual([]);
  });

  it("gives one hit for each premise, in the order of the text", () => {
    expect(numbers("TSLint runs on Node 20. CI uses Node 20 and Debian 11.")).toEqual([70, 60, 65]);
  });
});

it("does not read a number joined to an ordinary word as its version", () => {
  const entry = (context?: string[]): Entry[] => [{ ...FIXTURE_ENTRIES[0], match: { names: ["atom"], version: "1", context } }];
  expect(numbers("Install the Atom1 editor.", "reason", entry())).toEqual([60]);
  expect(numbers("Install the Atom1 editor.", "reason", entry(["editor"]))).toEqual([]);
  expect(numbers("Install the Atom version 1 editor.", "reason", entry(["editor"]))).toEqual([60]);
});

describe("positions", () => {
  const at = (text: string) => matchText("reason", text, FIXTURE_ENTRIES).map((hit) => text.slice(hit.start, hit.end));

  it("point into the original text", () => {
    expect(at("Use **Node v20.11** here")).toEqual(["Node v20.11"]);
    expect(at("Use Node version 20 here, or Node20")).toEqual(["Node version 20"]);
    expect(at("See [the plan](https://example.com/a_b).\n\n```\ncode\n```\nWe run `node:20-alpine`.")).toEqual(["node:20"]);
    expect(at("\u0130\u0130 stanbul runs Node 20")).toEqual(["Node 20"]);
    expect(at("\ud83d\ude80 Ship on Node 20 \ud83d\ude80")).toEqual(["Node 20"]);
  });
});

describe("hostile input", () => {
  const timed = (text: string, entries: Entry[] = FIXTURE_ENTRIES) => {
    const start = performance.now();
    matchText("reason", text, entries);
    return performance.now() - start;
  };

  it("does not read past the cap", () => {
    expect(numbers(`${" ".repeat(MATCH_TEXT_MAX)}Node 20`)).toEqual([]);
  });

  // Each would take seconds, or for ever, with a careless rule. The limit is
  // loose because shared machines are slow; a growing cost is far above it.
  it.each([
    ["one long word", "a".repeat(1_000_000)],
    ["spaces", `node${" ".repeat(20_000)}20`],
    ["open links", "](".repeat(10_000)],
    ["open brackets", "[".repeat(20_000)],
    ["quotes", '"a b '.repeat(4_000)],
    ["comments", "<!--".repeat(5_000)],
    ["fences", "```\n".repeat(5_000)],
    ["refused names", "from node 20 ".repeat(1_600)],
    ["names without a claim", "redis ".repeat(3_400)],
    ["names with a far claim", `${"redis is ".repeat(2_000)}bsd`],
    ["ambiguous names", `${"from request ".repeat(1_500)}package`],
    ["versions", `node ${"20.".repeat(6_000)}`],
    ["sentences", "a. ".repeat(6_600)],
    ["addresses", "https://".repeat(2_500)],
    ["headings", "# a\n".repeat(5_000)],
    ["stars and lines", "**\n".repeat(6_000)],
  ])("stays fast on %s", (_name, text) => {
    expect(timed(text)).toBeLessThan(500);
  });

  it("is not confused by odd premises", () => {
    const odd = (match: Entry["match"]): Entry[] => [{ ...FIXTURE_ENTRIES[0], match }];
    expect(numbers("anything", "reason", odd({}))).toEqual([]);
    expect(numbers("anything", "reason", odd({ names: ["", " "], ids: [""] }))).toEqual([]);
    expect(numbers("a (b+)+ c", "reason", odd({ ids: ["(b+)+"] }))).toEqual([60]);
  });
});

it("matches 5,000 characters against 300 premises quickly (NFR-12)", () => {
  const filler = "We keep the service small and the team owns its own deployments, with one runtime for all of it. ";
  const text = `${filler.repeat(51)}We run Node 20.`.slice(-5_000);
  const entries = Array.from({ length: 300 }, (_, i): Entry => ({ ...FIXTURE_ENTRIES[i % FIXTURE_ENTRIES.length], number: i + 1, match: { ...FIXTURE_ENTRIES[i % FIXTURE_ENTRIES.length].match } }));
  matchText("reason", text, entries);
  const times = Array.from({ length: 30 }, () => {
    const start = performance.now();
    matchText("reason", text, entries);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  console.info(`matching: median ${times[15].toFixed(2)} ms, slowest ${times[29].toFixed(2)} ms`);
  // The target is 10 ms. The limit is higher so that a busy CI machine does not fail it.
  expect(times[15]).toBeLessThan(40);
});
