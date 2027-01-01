import type { PremiseAnswer, PremiseEntry, PublicPremisePage, SearchPremisesInput } from "@repo/validators/premise";

import type { Prisma } from "../../app/generated/prisma/client";
import { CHECKS_LIVE } from "../../lib/premises/release";
import { prisma } from "../db/prisma";
import { captureError } from "../observability/sentry";
import { parseContent, type PremiseContent } from "./content";

// What decisions read from the register (Public Premises TDD, "Checking while
// you write"). Everything here is published: each query says so, and a number
// that is only a draft gets the same answer as one that does not exist.

type Db = Prisma.TransactionClient;

const PUBLISHED = { status: "PUBLISHED" } as const;
// Two changes can be in their hold at once (changed, then changed back).
const latestChanges = { where: { correctedAt: null }, orderBy: [{ confirmedAt: "desc" }, { id: "desc" }], take: 5, select: { id: true, fromAnswer: true, toAnswer: true, fanOutAt: true } } satisfies Prisma.Premise$changesArgs;

type WithChanges = { answer: PremiseAnswer; changedOn: Date | null; changes: { id: string; fromAnswer: PremiseAnswer; toAnswer: PremiseAnswer; fanOutAt: Date }[] };

// The answer that decisions go by: a change counts once its 10 minutes have
// passed, so one that is undone never reached a decision (FR-63). changeId is
// the change that gave this answer, when there was one.
export function settledAnswer(premise: WithChanges, now = new Date()): { answer: PremiseAnswer; changedOn: Date | null; changeId: string | null; held: boolean } {
  let { answer } = premise;
  const settled = [...premise.changes];
  while (settled[0] && settled[0].fanOutAt > now) answer = settled.shift()!.fromAnswer;
  const held = settled.length !== premise.changes.length;
  return { answer, changedOn: held ? null : premise.changedOn, changeId: settled[0]?.toAnswer === answer ? settled[0].id : null, held };
}

export const premiseRefSelect = { id: true, number: true, statement: true, answer: true, changedOn: true, sourceUrl: true, content: true, checkTarget: true, matchingOn: true, changes: latestChanges } as const satisfies Prisma.PremiseSelect;
export type PremiseRow = Prisma.PremiseGetPayload<{ select: typeof premiseRefSelect }>;

// One premise whose content cannot be read does not take the others, or the
// record that links to it, with it.
export function contentOf(row: { number: number; content: unknown }): PremiseContent | null {
  try {
    return parseContent(row.content);
  } catch (error) {
    captureError(error, { area: "premises", step: "content", number: row.number });
    return null;
  }
}

const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

// An entry as the browser gets it: the words of a notice and what to match.
export function toEntry(row: PremiseRow, now = new Date()): PremiseEntry | null {
  const content = contentOf(row);
  if (!content) return null;
  const { answer, changedOn } = settledAnswer(row, now);
  const endsOn = (row.checkTarget as { endsOn?: unknown } | null)?.endsOn;
  const license = content.kind === "LICENSE";
  return {
    number: row.number, statement: row.statement, kind: content.kind, answer,
    since: answer === "NO_LONGER" ? dayOf(changedOn) : null,
    until: answer === "HOLDS" && typeof endsOn === "string" ? endsOn : null,
    seenOn: content.knownBy ?? null,
    notice: content.notice, instead: content.instead,
    brokenFrom: license ? content.repository?.brokenFrom ?? null : null,
    holdsWhen: license ? content.holdsWhen : null,
    sourceUrl: row.sourceUrl, sourceName: content.sourceName, match: content.match,
  };
}

export type RegisterEntry = PremiseEntry & { id: string; changeId: string | null };

// What text is matched against: published, matching on, no open finding, and
// no change that can still be undone. Until the daily checks run nobody watches
// a premise that holds, so those are not offered.
export async function matchEntries(db: Db = prisma, now = new Date()): Promise<RegisterEntry[]> {
  const rows = await db.premise.findMany({
    where: { ...PUBLISHED, matchingOn: true, findings: { none: { status: "OPEN" } } },
    select: premiseRefSelect,
    orderBy: { number: "asc" },
  });
  return rows.flatMap((row) => {
    const { answer, changeId, held } = settledAnswer(row, now);
    if (held || (answer === "HOLDS" && !CHECKS_LIVE)) return [];
    const entry = toEntry(row, now);
    return entry ? [{ ...entry, id: row.id, changeId }] : [];
  });
}

// "P-0031", "p31" and "31" are the same number.
function numberIn(query: string): number | null {
  const found = /^(?:p-?)?0*([1-9]\d{0,6})$/i.exec(query.trim());
  return found ? Number(found[1]) : null;
}

// The published premises, for the register's list and for linking a reason.
export async function searchPremises(input: SearchPremisesInput): Promise<PublicPremisePage> {
  const number = input.query ? numberIn(input.query) : null;
  const where: Prisma.PremiseWhereInput = {
    ...PUBLISHED,
    ...(input.answer ? { answer: input.answer } : {}),
    ...(input.query ? { OR: [{ statement: { contains: input.query, mode: "insensitive" } }, ...(number ? [{ number }] : [])] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.premise.count({ where }),
    prisma.premise.findMany({
      where: { AND: [where, ...(input.cursor ? [{ number: { gt: input.cursor } }] : [])] },
      select: { number: true, statement: true, answer: true, changedOn: true, content: true },
      orderBy: { number: "asc" },
      take: input.take + 1,
    }),
  ]);
  const shown = rows.slice(0, input.take);
  return {
    items: shown.flatMap(({ content, ...row }) => {
      const read = contentOf({ number: row.number, content });
      return read ? [{ ...row, kind: read.kind, seenOn: read.knownBy ?? null }] : [];
    }),
    total,
    nextCursor: rows.length > input.take ? shown.at(-1)?.number ?? null : null,
  };
}
