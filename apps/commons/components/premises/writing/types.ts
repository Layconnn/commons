// What a decision form knows about a public premise (Public Premises TDD,
// "Checking while you write"). The browser list and the matcher hold more;
// these parts use only what is named here, so any entry with these fields fits.
export type PremiseKind = "END_OF_SUPPORT" | "RETIRED" | "IMAGE" | "LICENSE";

export type NoticeEntry = {
  number: number;
  statement: string;
  kind: PremiseKind;
  answer: "HOLDS" | "NO_LONGER";
  // Days as YYYY-MM-DD. `since` is null when no source gives the day; `seenOn` is then the day we saw it.
  since: string | null;
  until: string | null;
  seenOn?: string | null;
  // The headline, for example "Node 20 no longer gets security fixes".
  notice: string;
  // A name ("MDEx") or a whole sentence ("Its author suggests MDEx.").
  instead: string | null;
  // For a licence: the first version it covers, and the sentence about what keeps the old one.
  brokenFrom?: string | null;
  holdsWhen?: string | null;
  sourceUrl: string;
  sourceName: string;
};

export type Hit = { number: number; field: string; start: number; end: number };
export type MatchText<Entry extends NoticeEntry> = (field: string, text: string, entries: Entry[]) => Hit[];

// One text the person is writing. `id` is the id of its input or textarea;
// `field` is what the matcher and the saved notice call it.
export type WrittenField = { id: string; field: string; text: string; premise?: number | null };
export const REASON_FIELD = "reason";

// `by` names whoever relied on it, when that was not the person writing now.
export type NoticeAnswer = { answer: "RELIED"; note: string; by?: string } | { answer: "NOT_ABOUT" };
export const RELY_NOTE_MAX = 500;

// `id` is the saved reason's, when a saved decision is edited.
export type Reason = { key: string; id?: string; text: string; premise: number | null };
export const REASONS_MAX = 10;
export const REASON_TEXT_MAX = 300;
