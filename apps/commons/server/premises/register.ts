import type { PremiseUseTarget, PremiseUseTargetPage, PremiseUseTargetsInput, PublicPremise, PublicPremisePage, PublicPremiseRow, SearchPremisesInput } from "@repo/validators/premise";
import { unstable_cache } from "next/cache";

import type { Prisma } from "../../app/generated/prisma/client";
import { premiseNumber } from "../../lib/premises/name";
import { prisma } from "../db/prisma";
import { hasFullMember } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { captureError } from "../observability/sentry";
import { PREMISES_TAG } from "./cache";
import { premiseContentSchema } from "./content";

// What anyone may read of the register (Public Premises FR-2 to FR-5, FR-9).
// The only reader of premises for people who are not curators. Both reads ask
// for PUBLISHED, and name their fields: a draft, a curator, a finding's values
// and the decisions that rest on a premise are never loaded, so no page, search,
// picture or error can show them.

const published = { status: "PUBLISHED" } as const;
const rowSelect = {
  number: true, statement: true, answer: true, content: true, sourceUrl: true, changedOn: true, publishedAt: true,
  changes: { orderBy: [{ confirmedAt: "asc" }, { id: "asc" }], select: { toAnswer: true, changedOn: true, summary: true, sourceUrl: true, confirmedAt: true, correctedAt: true, correction: true } },
} satisfies Prisma.PremiseSelect;
const detailSelect = {
  ...rowSelect, checkKind: true, checkTarget: true, lastCheckedAt: true,
  findings: { where: { status: "OPEN" }, select: { createdAt: true }, take: 1 },
} satisfies Prisma.PremiseSelect;
type Row = Prisma.PremiseGetPayload<{ select: typeof rowSelect }>;
type Detail = Prisma.PremiseGetPayload<{ select: typeof detailSelect }>;

const dayOf = (value: Date) => value.toISOString().slice(0, 10);

// Publishing, changing and correcting are each one person's press.
const confirmedOn = (row: Row) => new Date(Math.max(...[row.publishedAt, ...row.changes.flatMap((change) => [change.confirmedAt, change.correctedAt])].map((date) => date?.getTime() ?? 0)));

function publicRow(row: Row) {
  const content = premiseContentSchema.safeParse(row.content);
  if (!content.success) {
    // One unreadable text must not take the register down.
    captureError(content.error, { area: "premises", step: "read", number: row.number });
    return null;
  }
  const { kind, sourceName, knownBy } = content.data;
  const publicFields: PublicPremiseRow = {
    number: row.number, statement: row.statement, answer: row.answer, kind, changedOn: row.changedOn,
    seenOn: row.answer === "NO_LONGER" && !row.changedOn ? knownBy ?? null : null,
    sourceUrl: row.sourceUrl, sourceName, confirmedOn: confirmedOn(row),
  };
  return { publicFields, content: content.data };
}

function publicPremise(row: Detail): PublicPremise | null {
  const read = publicRow(row);
  if (!read) return null;
  const { content } = read;
  const target = (row.checkTarget ?? {}) as { endsOn?: unknown };
  return {
    ...read.publicFields,
    why: content.why, holdsWhen: content.holdsWhen, ifYouReliedOnIt: content.ifYouReliedOnIt, instead: content.instead,
    checkKind: row.checkKind,
    until: row.answer === "HOLDS" && typeof target.endsOn === "string" ? target.endsOn : null,
    lastCheckedAt: row.lastCheckedAt, findingSince: row.findings[0]?.createdAt ?? null,
    // The file's entries and every change a curator confirmed, oldest first. A
    // corrected one stays, with its reason (FR-25).
    history: [
      ...content.history.map(({ on, text, sourceUrl, answer }) => ({ on, text, sourceUrl, answer: answer ?? null, corrected: null })),
      ...row.changes.map((change) => ({
        on: dayOf(change.changedOn), text: change.summary, sourceUrl: change.sourceUrl, answer: change.toAnswer,
        corrected: change.correctedAt ? { on: change.correctedAt, reason: change.correction ?? "" } : null,
      })),
    ].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)),
  };
}

// The cache keeps JSON, which has no dates.
const DATES = new Set(["changedOn", "confirmedOn", "lastCheckedAt", "findingSince"]);
const revive = <T>(text: string): T => JSON.parse(text, function (this: unknown, key, value: unknown) {
  const isDate = DATES.has(key) || (key === "on" && typeof this === "object" && this !== null && "reason" in this);
  return isDate && typeof value === "string" ? new Date(value) : value;
}) as T;

// Kept until a curator publishes, changes or corrects something
// (expirePremises). The hour is only for a page that was built while the
// database could not be reached. The node tests run without Next.js's cache.
const kept = <A extends unknown[]>(read: (...args: A) => Promise<string>, key: string): ((...args: A) => Promise<string>) =>
  process.env.NODE_ENV === "test" ? read : unstable_cache(read, [key], { tags: [PREMISES_TAG], revalidate: 3600 });

// The names are for search only, and go no further.
type Listed = { fact: PublicPremiseRow; names: string[] };
const readRegister = kept(async () => {
  const rows = await prisma.premise.findMany({ where: published, orderBy: { number: "asc" }, select: rowSelect });
  return JSON.stringify(rows.flatMap((row): Listed[] => {
    const read = publicRow(row);
    return read ? [{ fact: read.publicFields, names: [...(read.content.match.names ?? []), ...(read.content.match.ids ?? [])] }] : [];
  }));
}, "premises.register");
const readPremise = kept(async (number: number) => {
  const row = await prisma.premise.findFirst({ where: { number, ...published }, select: detailSelect });
  return JSON.stringify(row && publicPremise(row));
}, "premises.premise");

const register = async () => revive<Listed[]>(await readRegister());

/** Every published premise, by number. */
export async function publishedPremises(): Promise<PublicPremiseRow[]> {
  return (await register()).map(({ fact }) => fact);
}

/**
 * Whether anything is published. Links to the register, and sentences about it,
 * show only then. Never throws: a page that only wants to know whether to show a
 * link must not fail with the database.
 */
export async function premisesLive(): Promise<boolean> {
  try {
    return (await register()).length > 0;
  } catch (error) {
    captureError(error, { area: "premises", step: "live" });
    return false;
  }
}

// Every word must be in the statement, the number or the names it is known by.
// The order is the numbers', so the last number shown is the cursor.
export async function searchPremises(input: SearchPremisesInput): Promise<PublicPremisePage> {
  const words = (input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found = (await register()).filter(({ fact, names }) => {
    if (input.answer && fact.answer !== input.answer) return false;
    const text = [fact.statement, premiseNumber(fact.number), String(fact.number), ...names].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const from = input.cursor ? found.findIndex(({ fact }) => fact.number > input.cursor!) : 0;
  const items = from < 0 ? [] : found.slice(from, from + input.take);
  const last = items.at(-1);
  return { items: items.map(({ fact }) => fact), total: found.length, nextCursor: last && last !== found.at(-1) ? last.fact.number : null };
}

/** One published premise, or null: for a draft and for a number nobody has used alike. */
export async function findPremise(number: number): Promise<PublicPremise | null> {
  // The list first, so a guessed number costs no read and leaves nothing in the cache.
  if (!(await register()).some(({ fact }) => fact.number === number)) return null;
  return revive<PublicPremise | null>(await readPremise(number));
}

export async function premiseByNumber(number: number): Promise<PublicPremise> {
  const premise = await findPremise(number);
  if (!premise) throw new AppError("NOT_FOUND", "There is no premise with this number.");
  return premise;
}

// The decisions a person may add a premise to (FR-7): the ones they proposed or
// own, in workspaces where they are a full member. A replaced one is history.
export async function useTargets(userId: string, input: PremiseUseTargetsInput): Promise<PremiseUseTargetPage> {
  const rows = await prisma.decision.findMany({
    where: {
      OR: [{ createdById: userId }, { ownerId: userId }],
      status: { in: ["PROPOSED", "DECIDED"] }, deletedAt: null, workspace: { members: hasFullMember(userId) },
      ...(input.query ? { question: { contains: input.query, mode: "insensitive" } } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: input.take + 1,
    select: { id: true, question: true, status: true, workspace: { select: { id: true, name: true } } },
  });
  const items = rows.slice(0, input.take).map((row): PremiseUseTarget => ({
    workspaceId: row.workspace.id, workspaceName: row.workspace.name, decisionId: row.id, question: row.question, status: row.status === "PROPOSED" ? "PROPOSED" : "DECIDED",
  }));
  return { items, nextCursor: rows.length > input.take ? items.at(-1)!.decisionId : null };
}
