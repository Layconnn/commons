import {
  PREMISE_HOLD_MS,
  UNDO_REASON,
  type ChangePremiseInput,
  type ConfirmFindingInput,
  type CorrectChangeInput,
  type CuratedPremise,
  type PremiseAnswer,
  type PremiseChangeResult,
  type PremiseDraft,
  type PremiseFindingView,
  type PremiseImpact,
  type PremiseImportResult,
  type PremiseQueue,
  type PublishPremiseInput,
  type RejectFindingInput,
  type SendBackPremiseInput,
  type SetPremiseMatchingInput,
} from "@repo/validators/premise";

import type { Premise, PremiseChange, Prisma } from "../../app/generated/prisma/client";
import { premiseNumber } from "../../lib/premises/name";
import { unwatched } from "../../lib/premises/watched";
import { answerText } from "../../lib/premises/words";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { activityActorLabel } from "../services/activity.service";
import { expirePremises } from "./cache";
import { changedParts, parseContent, type FileColumns } from "./content";
import { emitCuratorChange } from "./curator";
import { findingWords, otherAnswer } from "./finding-words";
import { importDrafts, json, premiseSnapshot, readFiles } from "./import";
import { openFindings } from "./open-findings";

// What a curator does (Public Premises TDD, "Settling a finding"; FR-17 to
// FR-28, FR-72). The router has already asked requireCurator. No other module
// writes an answer or publishes, and every action here is one person's press on
// one premise. Each write locks the premise's row, so two tabs cannot settle
// the same thing twice, and adds an event in the same transaction.

type Tx = Prisma.TransactionClient;
const SNOOZE_MS = 7 * 86_400_000;
// Counts are shown once this many notices were answered (TDD, "For the curator").
export const NOTICES_MIN = 10;

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const dayOf = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

async function actorOf(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
  return { id: userId, label: activityActorLabel(user) };
}

async function lockPremise(tx: Tx, where: { number: number } | { id: string }): Promise<Premise> {
  const rows = "number" in where
    ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Premise" WHERE "number" = ${where.number} FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Premise" WHERE "id" = ${where.id} FOR UPDATE`;
  if (!rows[0]) throw new AppError("NOT_FOUND", "There is no premise with this number.");
  return tx.premise.findUniqueOrThrow({ where: { id: rows[0].id } });
}

// After the transaction: the public pages forget the old text, and every
// curator's open screen refetches.
function announce(userId: string, options: { findingId?: string; isPublic?: boolean } = {}) {
  if (options.isPublic ?? true) expirePremises();
  emitCuratorChange({ by: userId, ...(options.findingId ? { findingId: options.findingId } : {}) });
}

// Undo lasts until decisions start to reopen; after that it is a correction (FR-23).
const inHold = (change: Pick<PremiseChange, "fanOutAt" | "fanOutDoneAt" | "correctedAt">, now: Date) => !change.correctedAt && !change.fanOutDoneAt && change.fanOutAt > now;
const changeResult = (change: PremiseChange, number: number, now: Date): PremiseChangeResult =>
  ({ changeId: change.id, number, answer: change.toAnswer, fanOutAt: change.fanOutAt, undoable: inHold(change, now) });

const latestUncorrected = (db: Tx, premiseId: string) => db.premiseChange.findFirst({ where: { premiseId, correctedAt: null }, orderBy: [{ confirmedAt: "desc" }, { id: "desc" }] });

// Moves an answer: the change with its hold, the premise, and the event that
// remembers what was there before, for Undo and Correct.
async function moveAnswer(tx: Tx, premise: Premise, actorId: string, actorLabel: string, move: { to: PremiseAnswer; changedOn: string; summary: string; sourceUrl: string; finding?: { id: string; observed: unknown } }, now: Date) {
  const problem = unwatched({ answer: move.to, checkKind: premise.checkKind });
  if (problem) throw new AppError("PRECONDITION_FAILED", problem);
  const change = await tx.premiseChange.create({
    data: {
      premiseId: premise.id, findingId: move.finding?.id ?? null, fromAnswer: premise.answer, toAnswer: move.to, changedOn: day(move.changedOn),
      summary: move.summary, sourceUrl: move.sourceUrl, confirmedById: actorId, confirmedAt: now, fanOutAt: new Date(now.getTime() + PREMISE_HOLD_MS),
    },
  });
  const baseline = move.finding ? move.finding.observed : premise.baseline;
  await tx.premise.update({ where: { id: premise.id }, data: { answer: move.to, changedOn: change.changedOn, baseline: json(baseline) } });
  await tx.premiseEvent.create({
    data: {
      premiseId: premise.id, kind: "CONFIRMED", actorId, actorLabel,
      detail: {
        changeId: change.id, findingId: move.finding?.id ?? null, byHand: !move.finding, summary: move.summary, sourceUrl: move.sourceUrl,
        before: { answer: premise.answer, changedOn: dayOf(premise.changedOn), baseline: premise.baseline },
        after: { answer: move.to, changedOn: move.changedOn, baseline: (baseline ?? null) as Prisma.InputJsonValue },
      } as Prisma.InputJsonObject,
    },
  });
  return change;
}

// Counts of decisions that would reopen, and nothing else about them (FR-20).
async function impactOf(premiseId: string): Promise<PremiseImpact> {
  const [row] = await prisma.$queryRaw<PremiseImpact[]>`
    SELECT count(DISTINCT d."id")::int AS decisions, count(DISTINCT d."workspaceId")::int AS workspaces
    FROM "DecisionAssumption" a JOIN "Decision" d ON d."id" = a."decisionId" AND d."workspaceId" = a."workspaceId"
    WHERE a."premiseId" = ${premiseId} AND a."state" = 'HOLDING' AND d."status" = 'DECIDED' AND d."deletedAt" IS NULL`;
  return row ?? { decisions: 0, workspaces: 0 };
}

// A new text may also say when it changed, as long as no curator has moved the
// answer since: then the day is theirs.
const dayFromFile = (premise: Pick<Premise, "answer" | "changedOn">, file: FileColumns, moved: boolean) => (!moved && premise.answer === file.answer ? file.changedOn : premise.changedOn);

const ALREADY_SETTLED = "This was already settled.";

// The files never change while the server runs.
let bundled: Map<number, FileColumns> | undefined;
const bundledFiles = () => (bundled ??= new Map(readFiles().map((file) => [file.number, file])));

export const premiseCuratorService = {
  async queue(): Promise<PremiseQueue> {
    const [findings, drafts, published] = await Promise.all([
      openFindings(),
      prisma.premise.count({ where: { status: "DRAFT" } }),
      prisma.premise.count({ where: { status: "PUBLISHED" } }),
    ]);
    return { findings, drafts, published };
  },

  // Drafts to read, and new texts for premises that are already public.
  async drafts(files: ReadonlyMap<number, FileColumns> = bundledFiles()): Promise<PremiseDraft[]> {
    const rows = await prisma.premise.findMany({ orderBy: { number: "asc" }, include: { events: { where: { kind: "SENT_BACK" }, orderBy: { createdAt: "desc" }, take: 1 }, changes: { where: { correctedAt: null }, take: 1, select: { id: true } } } });
    return rows.flatMap((row) => {
      const file = row.status === "PUBLISHED" ? files.get(row.number) : undefined;
      const changed = file && file.statement === row.statement ? changedParts(row, file) : [];
      if (row.status === "PUBLISHED" && !changed.length) return [];
      const text = changed.length && file ? { content: file.content, sourceUrl: file.sourceUrl, contentHash: file.contentHash } : { content: parseContent(row.content), sourceUrl: row.sourceUrl, contentHash: row.contentHash };
      const { content } = text;
      const target = (row.checkTarget ?? {}) as { endsOn?: unknown };
      const note = row.events[0]?.detail as { note?: unknown; contentHash?: unknown } | undefined;
      return [{
        number: row.number, statement: row.statement, answer: row.answer, contentHash: text.contentHash, published: row.status === "PUBLISHED", changed,
        kind: content.kind, notice: content.notice, sourceUrl: text.sourceUrl, sourceName: content.sourceName, changedOn: changed.length && file ? dayFromFile(row, file, row.changes.length > 0) : row.changedOn, seenOn: content.knownBy ?? null,
        until: row.answer === "HOLDS" && typeof target.endsOn === "string" ? target.endsOn : null,
        why: content.why, holdsWhen: content.holdsWhen, ifYouReliedOnIt: content.ifYouReliedOnIt, instead: content.instead,
        history: content.history.map(({ on, text: what, sourceUrl }) => ({ on, text: what, sourceUrl })),
        evidence: content.evidence.map(({ quote, url }) => ({ quote, url })),
        // Only while the text is still the one that was sent back.
        sentBack: row.events[0] && note?.contentHash === text.contentHash ? { on: row.events[0].createdAt, note: String(note.note ?? "") } : null,
        blocked: unwatched(row),
      }];
    });
  },

  async published(now = new Date()): Promise<CuratedPremise[]> {
    const [rows, counts] = await Promise.all([
      prisma.premise.findMany({
        where: { status: "PUBLISHED" }, orderBy: { number: "asc" },
        include: { changes: { where: { correctedAt: null }, orderBy: [{ confirmedAt: "desc" }, { id: "desc" }], take: 1 } },
      }),
      prisma.decisionPremiseNotice.groupBy({ by: ["premiseId", "answer"], where: { answer: { not: null } }, _count: { _all: true } }),
    ]);
    const count = (premiseId: string, answer?: string) => counts.filter((row) => row.premiseId === premiseId && (!answer || row.answer === answer)).reduce((sum, row) => sum + row._count._all, 0);
    return rows.map((row) => {
      const answered = count(row.id);
      return {
        number: row.number, statement: row.statement, answer: row.answer, changedOn: row.changedOn, sourceUrl: row.sourceUrl, matchingOn: row.matchingOn,
        notices: answered >= NOTICES_MIN ? { answered, notAbout: count(row.id, "NOT_ABOUT") } : null,
        lastChange: row.changes[0] ? changeResult(row.changes[0], row.number, now) : null,
        blocked: unwatched({ answer: otherAnswer(row.answer), checkKind: row.checkKind }),
      };
    });
  },

  async impact(number: number): Promise<PremiseImpact> {
    const premise = await prisma.premise.findUnique({ where: { number }, select: { id: true } });
    if (!premise) throw new AppError("NOT_FOUND", "There is no premise with this number.");
    return impactOf(premise.id);
  },

  async importDrafts(userId: string, files?: readonly unknown[]): Promise<PremiseImportResult> {
    return importDrafts(await actorOf(userId), files);
  },

  // One premise, and only the text that was read: a hash that is not today's is
  // refused (FR-27). For a published premise it is its new text; its answer and
  // its check stay as they are.
  async publish(userId: string, input: PublishPremiseInput, files: ReadonlyMap<number, FileColumns> = bundledFiles()): Promise<{ number: number }> {
    const actor = await actorOf(userId);
    await prisma.$transaction(async (tx) => {
      const premise = await lockPremise(tx, { number: input.number });
      const event = (kind: string, detail: Prisma.InputJsonObject) => tx.premiseEvent.create({ data: { premiseId: premise.id, kind, actorId: actor.id, actorLabel: actor.label, detail } });
      // The public text of a premise that still holds says that someone watches it.
      const watched = () => { const problem = unwatched(premise); if (problem) throw new AppError("PRECONDITION_FAILED", problem); };
      const reread = () => { throw new AppError("CONFLICT", `The text of ${premiseNumber(premise.number)} changed after you opened it. Read it again, then publish it.`); };

      if (premise.status === "PUBLISHED") {
        const file = files.get(premise.number);
        if (!file || file.statement !== premise.statement || !changedParts(premise, file).length) throw new AppError("CONFLICT", `${premiseNumber(premise.number)} is already published.`);
        if (file.contentHash !== input.contentHash) reread();
        watched();
        const moved = (await latestUncorrected(tx, premise.id)) !== null;
        const next = { content: json(file.content) as Prisma.InputJsonValue, sourceUrl: file.sourceUrl, contentHash: file.contentHash, changedOn: dayFromFile(premise, file, moved) };
        await event("EDITED", { before: premiseSnapshot(premise), after: premiseSnapshot({ ...premise, ...next, content: file.content }) });
        await tx.premise.update({ where: { id: premise.id }, data: next });
        return;
      }
      if (premise.contentHash !== input.contentHash) reread();
      watched();
      await tx.premise.update({ where: { id: premise.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
      await event("PUBLISHED", { before: { status: "DRAFT" }, after: { status: "PUBLISHED", answer: premise.answer, contentHash: premise.contentHash } });
    });
    announce(userId);
    return { number: input.number };
  },

  async sendBack(userId: string, input: SendBackPremiseInput, files: ReadonlyMap<number, FileColumns> = bundledFiles()): Promise<{ number: number }> {
    const actor = await actorOf(userId);
    await prisma.$transaction(async (tx) => {
      const premise = await lockPremise(tx, { number: input.number });
      const file = premise.status === "PUBLISHED" ? files.get(premise.number) : undefined;
      if (premise.status === "PUBLISHED" && (!file || file.statement !== premise.statement || !changedParts(premise, file).length)) {
        throw new AppError("CONFLICT", `${premiseNumber(premise.number)} is already published.`);
      }
      await tx.premiseEvent.create({ data: { premiseId: premise.id, kind: "SENT_BACK", actorId: actor.id, actorLabel: actor.label, detail: { note: input.note, contentHash: file?.contentHash ?? premise.contentHash } } });
    });
    announce(userId, { isPublic: false });
    return { number: input.number };
  },

  async finding(findingId: string, now = new Date()): Promise<PremiseFindingView> {
    const row = await prisma.premiseFinding.findUnique({ where: { id: findingId }, include: { premise: true } });
    if (!row) throw new AppError("NOT_FOUND", "There is no such finding.");
    const { premise } = row;
    const change = await prisma.premiseChange.findUnique({ where: { findingId } });
    const words = findingWords({ checkKind: premise.checkKind, target: premise.checkTarget, before: row.before, observed: row.observed, statement: premise.statement, sourceUrl: premise.sourceUrl, foundOn: row.createdAt });
    // Once it is settled, the answer it was about: the premise may have moved since.
    const answer = change?.fromAnswer ?? premise.answer;
    return {
      id: row.id, number: premise.number, statement: premise.statement, createdAt: row.createdAt, status: row.status, settledAt: row.settledAt,
      rejectReason: row.rejectReason as PremiseFindingView["rejectReason"], corrected: Boolean(change?.correctedAt),
      ...words, answer, answerIfConfirmed: change?.toAnswer ?? otherAnswer(answer), impact: await impactOf(premise.id), sourceUrl: premise.sourceUrl,
      change: change ? changeResult(change, premise.number, now) : null,
    };
  },

  async confirm(userId: string, input: ConfirmFindingInput, now = new Date()): Promise<PremiseChangeResult> {
    const actor = await actorOf(userId);
    const result = await prisma.$transaction(async (tx) => {
      const { premise, finding } = await lockFinding(tx, input.findingId);
      const change = await moveAnswer(tx, premise, actor.id, actor.label, { ...input, to: otherAnswer(premise.answer), finding }, now);
      await tx.premiseFinding.update({ where: { id: finding.id }, data: { status: "CONFIRMED", settledAt: now, settledById: actor.id } });
      return changeResult(change, premise.number, now);
    });
    announce(userId, { findingId: input.findingId });
    return result;
  },

  // The answer stays. For the first two reasons what was found is accepted, so
  // tomorrow's check finds nothing new; a misread waits seven days (FR-22).
  async reject(userId: string, input: RejectFindingInput, now = new Date()): Promise<{ findingId: string }> {
    const actor = await actorOf(userId);
    await prisma.$transaction(async (tx) => {
      const { premise, finding } = await lockFinding(tx, input.findingId);
      const accepted = input.reason !== "MISREAD";
      await tx.premiseFinding.update({ where: { id: finding.id }, data: { status: "REJECTED", settledAt: now, settledById: actor.id, rejectReason: input.reason, note: input.note ?? null } });
      await tx.premise.update({ where: { id: premise.id }, data: accepted ? { baseline: json(finding.observed) } : { snoozedUntil: new Date(now.getTime() + SNOOZE_MS) } });
      await tx.premiseEvent.create({
        data: {
          premiseId: premise.id, kind: "REJECTED", actorId: actor.id, actorLabel: actor.label,
          detail: { findingId: finding.id, reason: input.reason, note: input.note ?? null, before: { baseline: premise.baseline }, after: { baseline: accepted ? finding.observed : premise.baseline } } as Prisma.InputJsonObject,
        },
      });
    });
    // Public too: the page stops saying that a person is looking.
    announce(userId, { findingId: input.findingId });
    return { findingId: input.findingId };
  },

  async changeByHand(userId: string, input: ChangePremiseInput, now = new Date()): Promise<PremiseChangeResult> {
    const actor = await actorOf(userId);
    const result = await prisma.$transaction(async (tx) => {
      const premise = await lockPremise(tx, { number: input.number });
      const code = premiseNumber(premise.number);
      if (premise.status !== "PUBLISHED") throw new AppError("CONFLICT", `${code} is not published yet.`);
      if (premise.answer === input.answer) throw new AppError("CONFLICT", `${code} already says “${answerText(premise.answer)}”.`);
      if (await tx.premiseFinding.count({ where: { premiseId: premise.id, status: "OPEN" } })) throw new AppError("CONFLICT", `A check found a change to ${code}. Settle that first.`);
      return changeResult(await moveAnswer(tx, premise, actor.id, actor.label, { ...input, to: input.answer }, now), premise.number, now);
    });
    announce(userId);
    return result;
  },

  // Undo is this with UNDO_REASON, and only during the hold (FR-23, FR-25). The
  // change stays in the history, marked as corrected.
  async correct(userId: string, input: CorrectChangeInput, now = new Date()): Promise<{ number: number; answer: PremiseAnswer }> {
    const actor = await actorOf(userId);
    const named = await prisma.premiseChange.findUnique({ where: { id: input.changeId }, select: { premiseId: true } });
    if (!named) throw new AppError("NOT_FOUND", "There is no such change.");
    const result = await prisma.$transaction(async (tx) => {
      const premise = await lockPremise(tx, { id: named.premiseId });
      const change = await tx.premiseChange.findUniqueOrThrow({ where: { id: input.changeId } });
      if (change.correctedAt) throw new AppError("CONFLICT", "This change was already corrected.");
      if ((await latestUncorrected(tx, premise.id))?.id !== change.id) throw new AppError("CONFLICT", "Only the latest change can be corrected.");
      const held = inHold(change, now);
      if (input.reason === UNDO_REASON && !held) throw new AppError("CONFLICT", "The 10 minutes have passed. Correct the change and say why.");

      const event = await tx.premiseEvent.findFirst({ where: { premiseId: premise.id, kind: "CONFIRMED", detail: { path: ["changeId"], equals: change.id } } });
      const before = (event?.detail as { before?: { changedOn?: string | null; baseline?: unknown } } | undefined)?.before;
      if (!before) throw new AppError("INTERNAL", "The change has no record of what was there before.");
      await tx.premiseChange.update({
        where: { id: change.id },
        // Still held: nothing has reopened, and now nothing will.
        data: { correctedAt: now, correctedById: actor.id, correction: input.reason, ...(held ? { fanOutDoneAt: now, correctionDoneAt: now } : {}) },
      });
      await tx.premise.update({ where: { id: premise.id }, data: { answer: change.fromAnswer, changedOn: before.changedOn ? day(before.changedOn) : null, baseline: json(before.baseline) } });
      await tx.premiseEvent.create({
        data: {
          premiseId: premise.id, kind: "CORRECTED", actorId: actor.id, actorLabel: actor.label,
          detail: {
            changeId: change.id, reason: input.reason, undone: held && input.reason === UNDO_REASON,
            before: { answer: premise.answer, changedOn: dayOf(premise.changedOn), baseline: premise.baseline },
            after: { answer: change.fromAnswer, changedOn: before.changedOn ?? null, baseline: before.baseline ?? null },
          } as Prisma.InputJsonObject,
        },
      });
      return { number: premise.number, answer: change.fromAnswer, findingId: change.findingId };
    });
    announce(userId, { ...(result.findingId ? { findingId: result.findingId } : {}) });
    return { number: result.number, answer: result.answer };
  },

  // Off: the premise stays public and can be linked, but gives no notices (FR-72).
  async setMatching(userId: string, input: SetPremiseMatchingInput): Promise<{ number: number; on: boolean }> {
    const actor = await actorOf(userId);
    const changed = await prisma.$transaction(async (tx) => {
      const premise = await lockPremise(tx, { number: input.number });
      if (premise.status !== "PUBLISHED") throw new AppError("CONFLICT", `${premiseNumber(premise.number)} is not published yet.`);
      if (premise.matchingOn === input.on) return false;
      await tx.premise.update({ where: { id: premise.id }, data: { matchingOn: input.on } });
      await tx.premiseEvent.create({ data: { premiseId: premise.id, kind: "MATCHING", actorId: actor.id, actorLabel: actor.label, detail: { before: { matchingOn: premise.matchingOn }, after: { matchingOn: input.on } } } });
      return true;
    });
    if (changed) announce(userId);
    return { number: input.number, on: input.on };
  },
};

// The finding with its premise locked, and still open (FR-24).
async function lockFinding(tx: Tx, findingId: string) {
  const named = await tx.premiseFinding.findUnique({ where: { id: findingId }, select: { premiseId: true } });
  if (!named) throw new AppError("NOT_FOUND", "There is no such finding.");
  const premise = await lockPremise(tx, { id: named.premiseId });
  const finding = await tx.premiseFinding.findUniqueOrThrow({ where: { id: findingId } });
  if (finding.status !== "OPEN") throw new AppError("CONFLICT", ALREADY_SETTLED);
  return { premise, finding };
}
