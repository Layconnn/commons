import { z } from "zod";
import { premiseNumber } from "./name";

// The format of a premise file (Public Premises TDD, "The premise file").
// A file is a draft. What a curator publishes, and every later change of an
// answer, lives in the database: merging a file confirms nothing.

const isDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};
/** A calendar day, 2026-04-30. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(isDay, "Not a real day");
/** A day, or a month when the source gives no day: 2025-12. */
const dayOrMonth = z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/, "Use YYYY-MM-DD or YYYY-MM")
  .refine((value) => isDay(value.length === 7 ? `${value}-01` : value), "Not a real date");
const text = (max: number) => z.string().trim().min(1).max(max);
const httpsUrl = z.url({ protocol: /^https$/ }).max(500);
const words = (max = 20) => z.array(text(100)).min(1).max(max);
const answer = z.enum(["HOLDS", "NO_LONGER"]);

export const premiseKindSchema = z.enum(["END_OF_SUPPORT", "RETIRED", "IMAGE", "LICENSE"]);

/** What tells the daily check where to look. Only a premise that still holds has one. */
export const premiseCheckSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("REPO_LICENSE"), repo: text(140).regex(/^[\w.-]+\/[\w.-]+$/), repoId: z.int().positive() }),
  z.strictObject({ kind: z.literal("END_DATE"), endsOn: day, scheduleUrl: httpsUrl.optional(), key: text(40).optional() }),
  z.strictObject({ kind: z.literal("NPM_DEPRECATED"), package: text(214) }),
  z.strictObject({ kind: z.literal("REPO_ARCHIVED"), repo: text(140).regex(/^[\w.-]+\/[\w.-]+$/), repoId: z.int().positive() }),
]);

/** What a quote is. An archive flag alone does not show that software was dropped. */
const evidenceSchema = z.strictObject({
  type: z.enum(["SCHEDULE", "NOTICE", "DEPRECATION", "ADVISORY", "LICENSE", "ARCHIVED"]),
  quote: text(700),
  url: httpsUrl,
});
const SAYS_IT_ENDED = new Set(["NOTICE", "DEPRECATION", "ADVISORY"]);

const historySchema = z.strictObject({
  on: dayOrMonth,
  text: text(300),
  sourceUrl: httpsUrl,
  /** The answer from this date on. A fact that turned and turned back has one for each turn. */
  answer: answer.optional(),
});

export const premiseMatchSchema = z.strictObject({
  names: words().optional(),
  version: text(20).regex(/^\d+(\.\d+)?$/, "A major version, or major.minor").optional(),
  ids: words().optional(),
  context: words(40).optional(),
  claim: words(40).optional(),
});

const packages = words(40).optional();
const repositorySchema = z.strictObject({
  npm: packages, docker: packages, cargo: packages, gem: packages, hex: packages, pypi: packages, nuget: packages,
  /** For a license: the first version it covers. */
  brokenFrom: text(20).optional(),
});

export const premiseFileSchema = z.strictObject({
  number: z.int().positive(),
  statement: text(200),
  answer,
  /** The day of the current answer, only when a primary source gives the day. */
  changedOn: day.optional(),
  /** No source gives the day: the day we saw that it is no longer true. */
  knownBy: day.optional(),
  kind: premiseKindSchema,
  /** The headline once it is no longer true, without a full stop. */
  notice: text(200).refine((value) => !value.endsWith("."), "Leave out the full stop"),
  why: text(500),
  holdsWhen: text(500).nullable(),
  ifYouReliedOnIt: text(500),
  /** What the project itself suggests: a name, or a whole sentence. */
  instead: text(200).nullable(),
  history: z.array(historySchema).min(1).max(40),
  sourceUrl: httpsUrl,
  sourceName: text(80),
  evidence: z.array(evidenceSchema).min(1).max(10),
  match: premiseMatchSchema,
  /** Sentences that the matching must find, and sentences it must leave alone. */
  examples: z.strictObject({ match: z.array(text(300)).min(3), noMatch: z.array(text(300)).min(3) }),
  repository: repositorySchema.nullable(),
  check: premiseCheckSchema.nullable(),
  review: z.strictObject({ writtenBy: text(80), verifiedBy: text(80), verifiedOn: day }),
}).superRefine((file, context) => {
  const fail = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });

  if (file.answer === "HOLDS") {
    if (!file.check) fail("check", "A premise that still holds needs a check");
    if (file.knownBy) fail("knownBy", "Only for a premise that is no longer true");
  } else {
    if (file.check) fail("check", "A premise that is no longer true is settled and has no check");
    if (Boolean(file.changedOn) === Boolean(file.knownBy)) fail("changedOn", "Give changedOn when a source gives the day, else knownBy");
  }

  const starts = file.history.map((entry) => entry.on);
  if (starts.some((on, index) => index > 0 && on < starts[index - 1])) fail("history", "Write the oldest entry first");
  if (file.changedOn && !starts.includes(file.changedOn)) fail("history", "The day it changed needs an entry");
  const turns = file.history.filter((entry) => entry.answer);
  const last = turns.at(-1);
  if (last && last.answer !== file.answer) fail("history", "The last turn must be today's answer");
  if (last && file.changedOn && last.on !== file.changedOn) fail("history", "The last turn must be on changedOn");
  if (turns.some((turn, index) => index > 0 && turn.answer === turns[index - 1].answer)) fail("history", "Two turns in a row give the same answer");

  if (!file.evidence.some((entry) => entry.url === file.sourceUrl)) fail("evidence", "Quote the source itself");
  if (file.kind === "RETIRED" && !file.evidence.some((entry) => SAYS_IT_ENDED.has(entry.type))) {
    fail("evidence", "Quote a notice, a deprecation or an advisory: an archived repository alone is not enough");
  }

  if (!file.match.names && !file.match.ids) fail("match", "Give a name or an identifier");
  if (file.match.version && !file.match.names) fail("match", "A version follows a name");
  if (file.kind === "LICENSE" && !file.match.claim) fail("match", "A license premise matches only where the text states the license");

  if (file.review.writtenBy.toLowerCase() === file.review.verifiedBy.toLowerCase()) fail("review", "Someone else must verify it");
});

export type PremiseFile = z.infer<typeof premiseFileSchema>;
export type PremiseCheck = z.infer<typeof premiseCheckSchema>;

/** Every number ever given, with its statement. A null statement is a number that is held back. */
export const premiseNumbersSchema = z.record(z.string().regex(/^[1-9]\d*$/), z.string().min(1).nullable());
export type PremiseNumbers = z.infer<typeof premiseNumbersSchema>;

export type NamedFile = { name: string; content: unknown };

/**
 * Everything wrong with the folder, one line each. Empty means that it is good.
 * `today` is a UTC day: a premise cannot still hold after its end date.
 */
export function premiseProblems(files: NamedFile[], numbers: PremiseNumbers, today: string): string[] {
  const problems: string[] = [];
  const names = new Map<number, string>();
  for (const { name, content } of files) {
    const parsed = premiseFileSchema.safeParse(content);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`${name}: ${issue.path.join(".") || "file"}: ${issue.message}`);
      continue;
    }
    const file = parsed.data;
    if (name !== `${premiseNumber(file.number)}.json`) problems.push(`${name}: the name must be ${premiseNumber(file.number)}.json`);
    const other = names.get(file.number);
    if (other) problems.push(`${name}: number ${file.number} is already used by ${other}`);
    names.set(file.number, name);

    const given = numbers[file.number];
    if (given === undefined) problems.push(`${name}: add number ${file.number} to numbers.json`);
    else if (given !== file.statement) problems.push(`${name}: number ${file.number} belongs to "${given}". A new statement needs a new number`);

    if (file.check?.kind === "END_DATE" && file.check.endsOn < today) problems.push(`${name}: its end date, ${file.check.endsOn}, has passed`);
    for (const [field, on] of [["changedOn", file.changedOn], ["knownBy", file.knownBy], ["verifiedOn", file.review.verifiedOn]] as const) {
      if (on && on > today) problems.push(`${name}: ${field} is in the future`);
    }
    if (file.history.some((entry) => entry.on > today)) problems.push(`${name}: history is in the future`);
  }
  for (const [number, statement] of Object.entries(numbers)) {
    if (statement !== null && !names.has(Number(number))) problems.push(`numbers.json: ${premiseNumber(Number(number))} has no file. A number is never removed`);
  }
  return problems;
}
