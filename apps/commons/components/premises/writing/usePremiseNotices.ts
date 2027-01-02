"use client";

import { useEffect, useRef, useState } from "react";

import { selectWords } from "./focus";
import { REASON_FIELD, RELY_NOTE_MAX, type MatchText, type NoticeAnswer, type NoticeEntry, type Reason, type WrittenField } from "./types";
import { noticeSentence } from "./words";

// The premises a decision relies on while someone writes it (Public Premises
// FR-58 to FR-60, FR-64, FR-67). Matching runs here, in the browser; nothing
// is sent anywhere. Pass `entries` and `match` as stable values: with no
// entries there are no notices, which is how the feature stays off.

export const MATCH_DELAY_MS = 300;
export const NOTICES_SHOWN = 3;

type Found = { number: number; fieldId: string; start: number; end: number; matched: string };
type Draft = { text: string; open: boolean };

export type PremiseNoticeItem<Entry extends NoticeEntry = NoticeEntry> = {
  entry: Entry;
  fieldId: string;
  answer: NoticeAnswer | null;
  // The note being written for "Rely on it anyway"; null while its box is closed.
  draft: string | null;
};
export type Watch<Entry extends NoticeEntry = NoticeEntry> = { number: number; entry: Entry | null; linked: boolean };
export type GivenAnswer = { number: number; fieldId: string } & NoticeAnswer;

// Without the name: the server knows who is saving.
const ownAnswer = (answer: NoticeAnswer): NoticeAnswer => (answer.answer === "RELIED" ? { answer: "RELIED", note: answer.note } : { answer: "NOT_ABOUT" });

export function usePremiseNotices<Entry extends NoticeEntry>({ fields, entries, match, initialAnswers }: {
  // In the order they stand in the form.
  fields: WrittenField[];
  entries: Entry[];
  match: MatchText<Entry>;
  // When editing a saved decision, by premise number.
  initialAnswers?: Record<number, NoticeAnswer>;
}) {
  const [found, setFound] = useState<Found[]>([]);
  const [answers, setAnswers] = useState<Record<number, NoticeAnswer>>(initialAnswers ?? {});
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [expanded, setExpanded] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const announced = useRef(new Set(Object.keys(initialAnswers ?? {}).map(Number)));

  const written = JSON.stringify(fields);
  useEffect(() => {
    const timer = setTimeout(() => {
      const next: Found[] = [];
      try {
        for (const { id, field, text, premise } of entries.length ? JSON.parse(written) as WrittenField[] : []) {
          const hits = match(field, text, entries);
          // A linked reason rests on its premise whatever its words say now.
          if (premise != null && !hits.some((hit) => hit.number === premise)) hits.push({ number: premise, field, start: 0, end: text.length });
          for (const hit of [...hits].sort((a, b) => a.start - b.start)) {
            next.push({ number: hit.number, fieldId: id, start: hit.start, end: hit.end, matched: text.slice(hit.start, hit.end) });
          }
        }
      } catch {
        // A matcher that fails shows nothing; writing goes on as without it.
        next.length = 0;
      }
      setFound((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));

      const gone = new Map(entries.filter((entry) => entry.answer === "NO_LONGER").map((entry) => [entry.number, entry]));
      const numbers = [...new Set(next.map((item) => item.number))].filter((number) => gone.has(number));
      const fresh = numbers.filter((number) => !announced.current.has(number));
      fresh.forEach((number) => announced.current.add(number));
      if (fresh.length) {
        const more = fresh.length - NOTICES_SHOWN;
        setAnnouncement([...fresh.slice(0, NOTICES_SHOWN).map((number) => noticeSentence(gone.get(number)!)), ...(more > 0 ? [`${more} more below.`] : [])].join(" "));
      } else if (!numbers.length) setAnnouncement("");
    }, MATCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [written, entries, match]);

  const byNumber = new Map(entries.map((entry) => [entry.number, entry]));
  const present = new Set(fields.map((field) => field.id));
  const current = found.filter((item) => present.has(item.fieldId));

  // One notice for each premise, at its first place in the form.
  const first = new Map<number, Found>();
  for (const item of current) if (byNumber.get(item.number)?.answer === "NO_LONGER" && !first.has(item.number)) first.set(item.number, item);
  const all: PremiseNoticeItem<Entry>[] = [...first.values()].map((item) => ({
    entry: byNumber.get(item.number)!,
    fieldId: item.fieldId,
    answer: answers[item.number] ?? null,
    draft: drafts[item.number]?.open ? drafts[item.number]!.text : null,
  }));

  // Three unanswered ones at most. One whose note is being written keeps its place.
  const open = all.filter((item) => !item.answer);
  const writing = open.filter((item) => item.draft !== null);
  const kept = new Set([...writing, ...open.filter((item) => item.draft === null).slice(0, Math.max(0, NOTICES_SHOWN - writing.length))]);
  const shown = all.filter((item) => item.answer || expanded || kept.has(item));
  const more = open.length - kept.size;
  const lastKept = open.filter((item) => kept.has(item)).at(-1);

  const linked = new Set(fields.flatMap((field) => (field.premise != null ? [field.premise] : [])));

  return {
    announcement,
    // Every answer that still has its words in the form, for saving. A note
    // that was written but not yet saved counts: the person chose to rely on it.
    answers: all.flatMap((item): GivenAnswer[] => {
      const place = { number: item.entry.number, fieldId: item.fieldId };
      if (item.answer) return [{ ...place, ...ownAnswer(item.answer) }];
      return item.draft?.trim() ? [{ ...place, answer: "RELIED", note: item.draft.trim() }] : [];
    }),
    noticesFor: (fieldId: string) => shown.filter((item) => item.fieldId === fieldId),
    moreAt: (fieldId: string) => (more > 0 && lastKept?.fieldId === fieldId ? { count: more, expanded, toggle: () => setExpanded((value) => !value) } : null),
    // The one quiet line beside a reason (FR-64).
    watchFor: (fieldId: string): Watch<Entry> | null => {
      const field = fields.find((item) => item.id === fieldId);
      if (field?.field !== REASON_FIELD) return null;
      if (field.premise != null) return { number: field.premise, entry: byNumber.get(field.premise) ?? null, linked: true };
      const hit = current.find((item) => item.fieldId === fieldId && byNumber.get(item.number)?.answer === "HOLDS" && !linked.has(item.number));
      return hit ? { number: hit.number, entry: byNumber.get(hit.number)!, linked: false } : null;
    },
    change: (number: number) => {
      const item = first.get(number);
      if (item) selectWords(item.fieldId, item);
    },
    answer: (number: number, value: NoticeAnswer | null) => {
      const before = answers[number];
      setDrafts((list) => ({ ...list, [number]: { text: before?.answer === "RELIED" ? before.note : list[number]?.text ?? "", open: false } }));
      setAnswers((list) => {
        const next = { ...list };
        if (value) next[number] = value; else delete next[number];
        return next;
      });
    },
    // Opens, types in or (null) closes the note. Closing keeps the text.
    write: (number: number, text: string | null) => setDrafts((list) => ({ ...list, [number]: text === null ? { text: list[number]?.text ?? "", open: false } : { text: text.slice(0, RELY_NOTE_MAX), open: true } })),
    draftOf: (number: number) => drafts[number]?.text ?? "",
  };
}

export type PremiseNotices = ReturnType<typeof usePremiseNotices<NoticeEntry>>;

// What the form sends: `reasons` and `premiseAnswers` of the create and edit
// input (TDD, "On save"). Relying on a premise in a reason links that reason;
// anywhere else, and when the reason already has a premise, the server adds one.
export function premisePayload(reasons: Reason[], prefix: string, answers: GivenAnswer[]) {
  const taken = new Set(reasons.flatMap((reason) => (reason.premise !== null ? [reason.premise] : [])));
  const onReason = new Map<string, { premise: number; relyNote: string }>();
  const premiseAnswers: { number: number; answer: NoticeAnswer["answer"]; note?: string }[] = [];
  for (const given of answers) {
    if (given.answer === "NOT_ABOUT") { premiseAnswers.push({ number: given.number, answer: "NOT_ABOUT" }); continue; }
    const reason = reasons.find((item) => reasonId(prefix, item.key) === given.fieldId);
    const free = reason && !onReason.has(reason.key) && (reason.premise === given.number || (reason.premise === null && !taken.has(given.number)));
    if (free) onReason.set(reason.key, { premise: given.number, relyNote: given.note });
    else premiseAnswers.push({ number: given.number, answer: "RELIED", note: given.note });
  }
  return {
    reasons: reasons.filter((reason) => reason.text.trim()).map((reason) => ({
      ...(reason.id ? { id: reason.id } : {}),
      text: reason.text.trim(),
      ...(reason.premise !== null ? { premise: reason.premise } : {}),
      ...onReason.get(reason.key),
    })),
    premiseAnswers,
  };
}

// The id of a reason's text box, and the reasons as fields for the hook.
export const reasonId = (prefix: string, key: string) => `${prefix}-reason-${key}`;
export function reasonFields(prefix: string, reasons: Reason[]): WrittenField[] {
  return reasons.map((reason) => ({ id: reasonId(prefix, reason.key), field: REASON_FIELD, text: reason.text, premise: reason.premise }));
}

// Only what there is to send: a decision without reasons or answers is sent as before.
export function sentPremises(payload: ReturnType<typeof premisePayload> | undefined) {
  return {
    ...(payload?.reasons.length ? { reasons: payload.reasons } : {}),
    ...(payload?.premiseAnswers.length ? { premiseAnswers: payload.premiseAnswers } : {}),
  };
}
