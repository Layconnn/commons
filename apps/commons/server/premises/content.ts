import { createHash } from "node:crypto";

import { z } from "zod";

import { premiseFileSchema, type PremiseFile } from "../../lib/premises/schema";

// A premise file as the database holds it (Public Premises TDD, "Data model").
// The statement, answer, day, source and check have columns. The rest is
// Premise.content: read it with parseContent, never by casting.
const { kind, notice, why, holdsWhen, ifYouReliedOnIt, instead, knownBy, sourceName, match, repository, evidence, history } = premiseFileSchema.shape;
export const premiseContentSchema = z.object({ kind, notice, why, holdsWhen, ifYouReliedOnIt, instead, knownBy, sourceName, match, repository, evidence, history });
export type PremiseContent = z.infer<typeof premiseContentSchema>;
export const parseContent = (content: unknown): PremiseContent => premiseContentSchema.parse(content);

// The same value gives the same text whatever the order of its keys: a jsonb
// column does not keep the order of the file.
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export type FileColumns = ReturnType<typeof fromFile>;

export function fromFile(file: PremiseFile) {
  const content = premiseContentSchema.parse(file);
  const { kind: checkKind = null, ...target } = file.check ?? {};
  const columns = {
    number: file.number,
    statement: file.statement,
    answer: file.answer,
    content,
    sourceUrl: file.sourceUrl,
    checkKind,
    checkTarget: checkKind ? target : null,
    changedOn: file.changedOn ? new Date(`${file.changedOn}T00:00:00.000Z`) : null,
  };
  // Everything the curator reads, and nothing else: new example sentences or a
  // new reviewer are not a new text.
  return { ...columns, contentHash: createHash("sha256").update(stable({ ...columns, changedOn: file.changedOn ?? null })).digest("hex") };
}

const TEXT_PARTS: Record<string, string> = {
  kind: "its kind", notice: "the headline", why: "why it matters", holdsWhen: "when it still holds", ifYouReliedOnIt: "what to do about it",
  instead: "what to use instead", knownBy: "the day we saw it", sourceName: "the source", match: "the words it matches", repository: "the packages it names",
  evidence: "the quotes", history: "the history",
};

// What a published premise's file says differently now, in words. Empty: the
// same text. The answer and the check are left out: a file cannot change those
// once a premise is published.
export function changedParts(stored: { content: unknown; sourceUrl: string }, file: FileColumns): string[] {
  const before = (stored.content ?? {}) as Record<string, unknown>;
  const after = file.content as Record<string, unknown>;
  const parts = Object.keys(TEXT_PARTS).filter((key) => stable(before[key] ?? null) !== stable(after[key] ?? null)).map((key) => TEXT_PARTS[key]!);
  if (stored.sourceUrl !== file.sourceUrl) parts.push("the source's address");
  return [...new Set(parts)];
}
