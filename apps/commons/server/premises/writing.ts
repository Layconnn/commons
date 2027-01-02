import {
  type DecisionNoticeView,
  type PremiseAnswerInput,
  type PremiseNoticeAnswer,
  type ReasonPremise,
} from "@repo/validators/premise";
import { DECISION_ASSUMPTIONS_MAX, type AssumptionState } from "@repo/validators/decision";

import type { Prisma } from "../../app/generated/prisma/client";
import { matchText, type Hit } from "../../lib/premises/match/text";
import { premiseNumber } from "../../lib/premises/name";
import { decisionText } from "../../lib/premises/written";
import { AppError } from "../errors/app-error";
import { captureError } from "../observability/sentry";
import { emitCuratorChange } from "./curator";
import { contentOf, matchEntries, premiseRefSelect, settledAnswer, toEntry, type PremiseRow, type RegisterEntry } from "./register";

// Premises in a decision that is being saved (Public Premises TDD, "On save").
// The browser showed notices while the person wrote; this does the same again
// on the text that is saved, and takes nothing from the browser on trust: the
// state of a linked reason comes from its premise, and an answer counts only
// for a premise that the saved text relies on. Call it in the transaction that
// writes the decision, before its revision is taken.

type Tx = Prisma.TransactionClient;
type Place = { workspaceId: string; decisionId: string };
export type Actor = { userId: string; label: string };
const REASON = "reason";
const MATCHED_MAX = 120;

export async function premisesNotBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

let match: typeof matchText = matchText;
export function setMatcherForTests(next: typeof matchText | null): void { match = next ?? matchText; }

// The list is read before the decision's transaction: a failure here must not
// take the decision with it. null means that nothing can be checked now.
export async function entriesForSave(): Promise<RegisterEntry[] | null> {
  try {
    return await matchEntries();
  } catch (error) {
    captureError(error, { area: "premises", step: "list" });
    return null;
  }
}

type Reason = { id: string; text: string; premiseId: string | null };
type Found = { entry: RegisterEntry; field: string; matched: string; reasonId: string | null };

// The first place of each premise that is no longer true, in the order of the
// form. A linked reason rests on its premise whatever its words say.
function findPremises(text: { field: string; text: string }[], reasons: Reason[], entries: RegisterEntry[]): Found[] {
  const byNumber = new Map(entries.filter((entry) => entry.answer === "NO_LONGER").map((entry) => [entry.number, entry]));
  const found = new Map<number, Found>();
  const add = (hit: Hit, from: string, reasonId: string | null) => {
    const entry = byNumber.get(hit.number);
    const before = found.get(hit.number);
    // A reason that says the same as an earlier field is the one to link.
    if (before) before.reasonId ??= reasonId;
    else if (entry) found.set(hit.number, { entry, field: hit.field, matched: from.slice(hit.start, hit.end).slice(0, MATCHED_MAX), reasonId });
  };
  const inOrder = (hits: Hit[]) => [...hits].sort((a, b) => a.start - b.start);
  const gone = [...byNumber.values()];
  for (const item of text) for (const hit of inOrder(match(item.field, item.text, gone))) add(hit, item.text, null);
  for (const reason of reasons) {
    for (const hit of inOrder(match(REASON, reason.text, gone))) add(hit, reason.text, reason.id);
    const linked = gone.find((entry) => entry.id === reason.premiseId);
    if (linked) add({ number: linked.number, field: REASON, start: 0, end: reason.text.length }, reason.text, reason.id);
  }
  return [...found.values()];
}

const textSelect = { question: true, outcome: true, type: true, rationale: true, alternatives: true, followUp: true, templateFields: true } as const;
const reasonSelect = { id: true, position: true, text: true, state: true, note: true, premiseId: true, acknowledgedAt: true } as const;

async function readSaved(db: Tx, { decisionId }: Place) {
  const [text, reasons, notices] = await Promise.all([
    db.decision.findUniqueOrThrow({ where: { id: decisionId }, select: textSelect }),
    db.decisionAssumption.findMany({ where: { decisionId }, orderBy: { position: "asc" }, select: reasonSelect }),
    db.decisionPremiseNotice.findMany({ where: { decisionId }, select: noticeSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
  ]);
  return { text: decisionText(text), reasons, notices };
}

// A matcher that fails gives no notices; the decision is saved all the same.
// The error is reported without the text.
function safely(text: { field: string; text: string }[], reasons: Reason[], entries: RegisterEntry[]): Found[] | null {
  try {
    return findPremises(text, reasons, entries);
  } catch {
    captureError(new Error("Premise matching failed"), { area: "premises", step: "match" });
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reasons
// ---------------------------------------------------------------------------

// Fields left out (undefined) keep what an existing reason has. premise null unlinks.
export type WrittenReason = { id?: string; text: string; premise?: number | null; state?: AssumptionState; note?: string | null; relyNote?: string };

const NO_PREMISE = "There is no public premise with this number.";

// What a reason linked to this premise says, and never what was sent (FR-30).
// The database refuses an acknowledgement on a reason that holds.
function linkedState(premise: PremiseRow, acknowledgedAt: Date | null, now: Date) {
  const { answer, changeId } = settledAnswer(premise, now);
  return answer === "HOLDS"
    ? { state: "HOLDING" as const, acknowledgedAt: null, failedByChangeId: null }
    : { state: "FAILED" as const, acknowledgedAt, failedByChangeId: changeId };
}

// The full list in order: kept ids are updated, new ones added, the rest
// removed. Answers with the premises that no reason rests on any more. Linking
// one that is no longer true to a decided decision is "Link only" (FR-31): the
// decision stands, and the person has seen it.
export async function saveReasons(tx: Tx, place: Place, items: WrittenReason[], { decided = false, now = new Date() } = {}): Promise<{ unlinked: string[] }> {
  const existing = await tx.decisionAssumption.findMany({ where: { decisionId: place.decisionId }, select: reasonSelect });
  const byId = new Map(existing.map((item) => [item.id, item]));
  if (items.some((item) => item.id && !byId.has(item.id))) throw new AppError("BAD_REQUEST", "An assumption was removed meanwhile. Reload and try again.");

  const numbers = items.flatMap((item) => (item.premise == null ? [] : [item.premise]));
  const linkedIds = existing.flatMap((item) => (item.premiseId ? [item.premiseId] : []));
  const premises = numbers.length || linkedIds.length
    ? await tx.premise.findMany({ where: { status: "PUBLISHED", OR: [{ number: { in: numbers } }, { id: { in: linkedIds } }] }, select: premiseRefSelect })
    : [];
  const resolved = items.map((item) => {
    const previous = item.id ? byId.get(item.id) ?? null : null;
    const premise = item.premise === undefined
      ? premises.find((row) => row.id === previous?.premiseId) ?? null
      : item.premise === null ? null : premises.find((row) => row.number === item.premise) ?? null;
    if (item.premise != null && !premise) throw new AppError("BAD_REQUEST", NO_PREMISE);
    return { item, previous, premise };
  });
  const links = resolved.flatMap(({ premise }) => (premise ? [premise.id] : []));
  if (new Set(links).size !== links.length) throw new AppError("BAD_REQUEST", "Each premise can be linked once.");

  const kept = new Set(items.flatMap((item) => (item.id ? [item.id] : [])));
  const removed = existing.filter((item) => !kept.has(item.id)).map((item) => item.id);
  if (removed.length) await tx.decisionAssumption.deleteMany({ where: { id: { in: removed }, decisionId: place.decisionId } });
  // A link that moves from one reason to another leaves the first one first.
  const moving = resolved.flatMap(({ previous, premise }) => (previous?.premiseId && previous.premiseId !== premise?.id ? [previous.id] : []));
  if (moving.length) await tx.decisionAssumption.updateMany({ where: { id: { in: moving } }, data: { premiseId: null } });

  for (const [position, { item, previous, premise }] of resolved.entries()) {
    const sentNote = item.note === undefined ? previous?.note ?? null : item.note?.trim() || null;
    let follows;
    if (premise) {
      const before = previous?.premiseId === premise.id ? previous.acknowledgedAt : null;
      follows = linkedState(premise, item.relyNote || (decided && previous?.premiseId !== premise.id) ? before ?? now : before, now);
      if (item.state && item.state !== follows.state) {
        throw new AppError("BAD_REQUEST", `This reason follows ${premiseNumber(premise.number)}, so its state can't be set by hand. Unlink it first.`);
      }
    } else {
      // Unlinking keeps the last state and makes it the person's own (FR-30).
      follows = { state: item.state ?? previous?.state ?? "HOLDING" as const, acknowledgedAt: null, failedByChangeId: null };
    }
    const data = { position, text: item.text, premiseId: premise?.id ?? null, note: item.relyNote && follows.state === "FAILED" ? item.relyNote : sentNote, ...follows };
    if (previous) {
      await tx.decisionAssumption.update({ where: { id: previous.id }, data: { ...data, ...(previous.state !== follows.state ? { checkedAt: now } : {}) } });
    } else {
      await tx.decisionAssumption.create({ data: { ...place, ...data, checkedAt: follows.state === "FAILED" ? now : null } });
    }
  }
  return { unlinked: linkedIds.filter((id) => !links.includes(id)) };
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------

export const noticeSelect = {
  id: true, premiseId: true, field: true, matched: true, answer: true, note: true, answeredById: true, answeredByLabel: true, answeredAt: true,
  premise: { select: premiseRefSelect },
} as const satisfies Prisma.DecisionPremiseNoticeSelect;
type NoticeRow = Prisma.DecisionPremiseNoticeGetPayload<{ select: typeof noticeSelect }>;

type Given = { answer: PremiseNoticeAnswer; note: string | null };

// The answers a form sent, with "Rely on it anyway" given on a reason itself.
export function givenAnswers(answers: readonly PremiseAnswerInput[] = [], reasons: readonly WrittenReason[] = []): Map<number, Given> {
  const given = new Map<number, Given>();
  for (const { number, answer, note } of answers) given.set(number, { answer, note: answer === "RELIED" ? note ?? null : null });
  for (const { premise, relyNote } of reasons) if (premise != null && relyNote) given.set(premise, { answer: "RELIED", note: relyNote });
  return given;
}

// Matches the saved text and keeps one notice for each premise it relies on
// (TDD, "On save", steps 2 to 4). Answers with whether a reason was changed.
//
// - An answer that says what is already saved keeps the name and the day of
//   whoever gave it. One for a premise the text does not rely on is ignored.
// - When the words are gone an unanswered notice goes too. An answered one
//   stays, so that it still counts and comes back with the words; its `matched`
//   is then empty, and nobody is shown it.
// - A premise that is not in `entries` (matching is off, a check found
//   something) keeps the notices it has.
export async function syncNotices(tx: Tx, place: Place, { actor, entries, answers = new Map(), unlinked = [], now = new Date() }: {
  actor: Actor;
  entries: RegisterEntry[] | null;
  answers?: Map<number, Given>;
  unlinked?: string[];
  now?: Date;
}): Promise<{ reasonsChanged: boolean }> {
  if (!entries?.length) return { reasonsChanged: false };
  const { text, reasons, notices } = await readSaved(tx, place);
  const found = safely(text, reasons, entries);
  if (!found) return { reasonsChanged: false };
  let reasonsChanged = false;
  const saved = new Map(notices.map((notice) => [notice.premiseId, notice]));

  for (const { entry, field, matched, reasonId } of found) {
    const before = saved.get(entry.id);
    saved.delete(entry.id);
    const linked = reasons.find((reason) => reason.premiseId === entry.id);
    const sent = answers.get(entry.number);
    // Linked as it is ("Link only"): the person has seen that it is no longer true.
    if (!before && !sent && linked?.acknowledgedAt) continue;

    // Linking takes back "Not about this"; unlinking takes back "Rely on it anyway".
    const takenBack = before?.answer === "NOT_ABOUT" ? Boolean(linked) : before?.answer === "RELIED" && unlinked.includes(entry.id);
    const same = Boolean(sent && before && !takenBack && before.answer === sent.answer && before.note === sent.note);
    const answer = sent && !same
      ? { answer: sent.answer, note: sent.note, answeredById: actor.userId, answeredByLabel: actor.label, answeredAt: now }
      : takenBack ? { answer: null, note: null, answeredById: null, answeredByLabel: null, answeredAt: null } : {};
    const data = { field, matched, ...answer };
    if (before) await tx.decisionPremiseNotice.update({ where: { id: before.id }, data });
    else await tx.decisionPremiseNotice.create({ data: { ...place, premiseId: entry.id, ...data } });
    // The curator's counts of answers. Without `by`: a curator need not be in
    // this workspace, and learns from it only that a count has moved.
    if ("answer" in answer) emitCuratorChange();

    if (sent?.answer === "RELIED") {
      const rests = { premiseId: entry.id, state: "FAILED" as const, failedByChangeId: entry.changeId, note: sent.note };
      const reason = linked ?? reasons.find((item) => item.id === reasonId && !item.premiseId);
      if (reason) {
        if (reason.acknowledgedAt && reason.premiseId === entry.id && reason.note === sent.note) continue;
        await tx.decisionAssumption.update({ where: { id: reason.id }, data: { ...rests, acknowledgedAt: reason.acknowledgedAt ?? now, ...(reason.state === "FAILED" ? {} : { checkedAt: now }) } });
        Object.assign(reason, { premiseId: entry.id });
      } else if (reasons.length < DECISION_ASSUMPTIONS_MAX) {
        // The words were in another field: the reason is the premise itself (FR-62).
        const position = (reasons.at(-1)?.position ?? -1) + 1;
        reasons.push(await tx.decisionAssumption.create({ data: { ...place, position, text: entry.statement, ...rests, acknowledgedAt: now, checkedAt: now }, select: reasonSelect }));
      } else continue; // Ten already: the note stays on the notice.
      reasonsChanged = true;
    }
    if (sent?.answer === "NOT_ABOUT" && linked) {
      // A reason that "Rely on it anyway" added goes with that answer. Any
      // other is the person's own text: it only stops following the premise.
      if (before?.answer === "RELIED" && before.field !== REASON && linked.text === entry.statement) {
        await tx.decisionAssumption.delete({ where: { id: linked.id } });
        reasons.splice(reasons.indexOf(linked), 1);
      } else {
        await tx.decisionAssumption.update({
          where: { id: linked.id },
          data: { premiseId: null, state: "HOLDING", acknowledgedAt: null, failedByChangeId: null, checkedAt: now, ...(before?.note && before.note === linked.note ? { note: null } : {}) },
        });
      }
      reasonsChanged = true;
    }
  }

  const read = new Set(entries.map((entry) => entry.id));
  const gone = [...saved.values()].filter((notice) => read.has(notice.premiseId));
  const unanswered = gone.filter((notice) => !notice.answer).map((notice) => notice.id);
  if (unanswered.length) await tx.decisionPremiseNotice.deleteMany({ where: { id: { in: unanswered } } });
  const answered = gone.filter((notice) => notice.answer && notice.matched).map((notice) => notice.id);
  if (answered.length) await tx.decisionPremiseNotice.updateMany({ where: { id: { in: answered } }, data: { matched: "" } });
  return { reasonsChanged };
}

// ---------------------------------------------------------------------------
// On the record
// ---------------------------------------------------------------------------

export function reasonPremise(premise: PremiseRow | null, now = new Date()): ReasonPremise | null {
  if (!premise) return null;
  const { answer, changedOn } = settledAnswer(premise, now);
  return { number: premise.number, statement: premise.statement, answer, changedOn, sourceUrl: premise.sourceUrl, sourceName: contentOf(premise)?.sourceName ?? new URL(premise.sourceUrl).hostname };
}

function shownPremise(row: PremiseRow, now: Date): DecisionNoticeView["premise"] | null {
  const entry = toEntry(row, now);
  if (!entry) return null;
  const { match: _match, ...words } = entry;
  void _match;
  return words;
}

// The notices a record shows (FR-68): those whose words are still in it, for
// premises that are no longer true. Turning a premise's matching off takes
// back its open questions, and no one's answer.
export function noticeViews(rows: NoticeRow[], now = new Date()): DecisionNoticeView[] {
  return rows.flatMap((row) => {
    if (!row.matched || (!row.answer && !row.premise.matchingOn) || settledAnswer(row.premise, now).answer !== "NO_LONGER") return [];
    const premise = shownPremise(row.premise, now);
    if (!premise) return [];
    return [{
      id: row.id, field: row.field, matched: row.matched, premise, answer: row.answer, note: row.note,
      answeredById: row.answeredById, answeredBy: row.answeredByLabel, answeredAt: row.answeredAt,
    }];
  });
}

// The same check again on what is saved now, without saving anything (FR-69):
// a fact may have changed since the text was written.
export async function recheckNotices(db: Tx, place: Place, entries: RegisterEntry[] | null, now = new Date()): Promise<DecisionNoticeView[]> {
  const { text, reasons, notices } = await readSaved(db, place);
  const views = noticeViews(notices, now);
  const found = entries?.length ? safely(text, reasons, entries) : null;
  if (!found) return views;
  const answered = new Map(notices.filter((notice) => notice.answer).map((notice) => [notice.premiseId, notice]));
  return found.flatMap(({ entry, field, matched }) => {
    const view = views.find((item) => item.premise.number === entry.number);
    if (view) return [view];
    if (reasons.some((reason) => reason.premiseId === entry.id && reason.acknowledgedAt)) return [];
    const { id: _id, changeId: _changeId, match: _match, ...premise } = entry;
    void _id; void _changeId; void _match;
    // Answered before, and the words are back.
    const before = answered.get(entry.id);
    return [{ id: before?.id ?? null, field, matched, premise, answer: before?.answer ?? null, note: before?.note ?? null, answeredById: before?.answeredById ?? null, answeredBy: before?.answeredByLabel ?? null, answeredAt: before?.answeredAt ?? null }];
  });
}
