import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import numbers from "@/premises/numbers.json";
import { premiseFileSchema, premiseNumbersSchema, premiseProblems, type NamedFile, type PremiseFile } from "./schema";

// Vitest runs in apps/commons.
const folder = resolve("premises");
const files: NamedFile[] = readdirSync(folder)
  .filter((name) => name.endsWith(".json") && name !== "numbers.json" && name !== "examples.json")
  .sort()
  .map((name) => ({ name, content: JSON.parse(readFileSync(resolve(folder, name), "utf8")) as unknown }));
const today = new Date().toISOString().slice(0, 10);

/** The bundle of the files: `vitest -u` writes it again. */
function bundle(names: string[]) {
  const ids = names.map((name) => name.replace(/\.json$/, ""));
  return [
    "// Generated from the files in this folder by `vitest run lib/premises -u`. Do not edit.",
    ...ids.map((id) => `import ${id.replace("-", "")} from "./${id}.json";`),
    "",
    "/** Every premise file, by number. Parse each with `premiseFileSchema` before use. */",
    `export const premiseFiles: readonly unknown[] = [${ids.map((id) => id.replace("-", "")).join(", ")}];`,
    "",
  ].join("\n");
}

describe("the premise files", () => {
  it("meet the format and the bar", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(premiseProblems(files, premiseNumbersSchema.parse(numbers), today)).toEqual([]);
  });

  it("are all in the bundle", async () => {
    await expect(bundle(files.map((file) => file.name))).toMatchFileSnapshot(resolve(folder, "index.ts"));
  });

  it("do not say that a person has confirmed them", () => {
    for (const { name, content } of files) {
      const { evidence, ...ours } = content as PremiseFile;
      expect(evidence.length, name).toBeGreaterThan(0);
      expect(JSON.stringify(ours), name).not.toMatch(/\b(confirmed|curator|approved|a person|human)\b/i);
    }
  });
});

// What Home says we found in public projects (arch redesign FRD, FR-15).
describe("the examples", () => {
  const found = JSON.parse(readFileSync(resolve(folder, "examples.json"), "utf8")) as {
    checkedOn: string; projects: number; worthActingOn: number; inDecisions: number;
    maintainersAsked: { on: string; maintainers: number; findings: number };
    examples: { text: string; foundOn: string; reviewedBy: string; reviewedOn: string; named: boolean; agreedBy: string | null }[];
  };

  it("has totals that add up", () => {
    expect(found.checkedOn <= today).toBe(true);
    expect(found.worthActingOn).toBeLessThanOrEqual(found.projects);
    expect(found.inDecisions).toBeLessThanOrEqual(found.worthActingOn);
    expect(found.maintainersAsked.findings).toBeLessThanOrEqual(found.worthActingOn);
    expect(found.maintainersAsked.on >= found.checkedOn).toBe(true);
  });

  it("shows at most three, each reviewed, and names a project only with its agreement", () => {
    expect(found.examples.length).toBeLessThanOrEqual(3);
    for (const example of found.examples) {
      expect(example.reviewedBy && example.reviewedOn, example.text).toBeTruthy();
      if (example.named) expect(example.agreedBy, example.text).toBeTruthy();
    }
    if (!found.examples.some((example) => example.named)) expect(JSON.stringify(found)).not.toMatch(/https?:|github\.com|[\w-]+\/[\w-]+/i);
  });
});

// The matching is its own row of the delivery plan. Its module is loaded by
// path so that either can be merged first; until then this is shown as skipped.
const matcher = resolve("lib/premises/match/text.ts");
type MatchText = (field: string, text: string, entries: unknown[]) => { number: number }[];

describe.skipIf(!existsSync(matcher))("the sentences of each file", () => {
  it("are matched, or left alone, as the file says", async () => {
    const { matchText } = (await import(/* @vite-ignore */ matcher)) as { matchText: MatchText };
    const entries = files.map((file) => premiseFileSchema.parse(file.content)).map((file) => ({
      number: file.number, statement: file.statement, kind: file.kind, answer: file.answer,
      since: file.changedOn ?? null, until: file.check?.kind === "END_DATE" ? file.check.endsOn : null,
      notice: file.notice, instead: file.instead, sourceUrl: file.sourceUrl, sourceName: file.sourceName, match: file.match,
    }));
    const wrong: string[] = [];
    for (const { content } of files) {
      const { number, examples } = premiseFileSchema.parse(content);
      const finds = (sentence: string) => matchText("reason", sentence, entries).some((hit) => hit.number === number);
      for (const sentence of examples.match) if (!finds(sentence)) wrong.push(`${number} misses: ${sentence}`);
      for (const sentence of examples.noMatch) if (finds(sentence)) wrong.push(`${number} should leave alone: ${sentence}`);
    }
    expect(wrong).toEqual([]);
  }, 30_000);
});
