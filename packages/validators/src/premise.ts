import { z } from "zod";

// Public Premises (TDD, APIs). This file imports no other schema of ours:
// decision.ts imports it.

const id = z.string().cuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const version = z.number().int().positive();

export const PREMISE_ANSWERS = ["HOLDS", "NO_LONGER"] as const;
export const PREMISE_KINDS = ["END_OF_SUPPORT", "RETIRED", "IMAGE", "LICENSE"] as const;
export const PREMISE_NOTICE_ANSWERS = ["RELIED", "NOT_ABOUT"] as const;
// "Only the wording changed", "It changed, but the statement is still true",
// "Commons read it wrong" (FR-22).
export const PREMISE_REJECT_REASONS = ["WORDING", "STILL_TRUE", "MISREAD"] as const;
export type PremiseAnswer = (typeof PREMISE_ANSWERS)[number];
export type PremiseKind = (typeof PREMISE_KINDS)[number];
export type PremiseNoticeAnswer = (typeof PREMISE_NOTICE_ANSWERS)[number];
export type PremiseRejectReason = (typeof PREMISE_REJECT_REASONS)[number];

// Why it is still right to rely on it (FR-60), and why a decision is kept (FR-36).
export const PREMISE_NOTE_MAX = 500;
export const KEEP_REASON_MAX = 2000;
export const PREMISE_ANSWERS_MAX = 50;
// A correction is explained in 10 characters or more (FR-25). Undo is a
// correction with this fixed reason (TDD, "Settling a finding").
export const CORRECTION_MIN = 10;
export const UNDO_REASON = "Undone within 10 minutes";
// How long a confirmed change waits before decisions reopen (FR-33).
export const PREMISE_HOLD_MS = 10 * 60_000;

// 31, never "P-0031": the address form is read by lib/premises/name.ts.
export const premiseNumberSchema = z.number().int().positive().max(1_000_000);
const httpsUrl = z.url({ protocol: /^https$/ }).max(500);
const isDay = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};
// A calendar day that has begun (UTC): a fact cannot change tomorrow (FR-21).
const pastDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-31.").refine(isDay, "Choose a real date.")
  .refine((value) => value <= new Date().toISOString().slice(0, 10), "Choose a day that is not in the future.");

// ---------------------------------------------------------------------------
// While writing (FR-57 to FR-62)
// ---------------------------------------------------------------------------

// A reason in the create and edit form. Its state is never sent: a linked
// reason follows its premise (FR-30). relyNote is "Rely on it anyway".
const reasonFields = z.object({
  text: text(300),
  premise: premiseNumberSchema.optional(),
  relyNote: text(PREMISE_NOTE_MAX).optional(),
}).strict();
const needsPremise = (reason: { premise?: number; relyNote?: string }) => !reason.relyNote || reason.premise !== undefined;
const noteProblem = { message: "A note needs the premise it is about.", path: ["relyNote"] };
export const decisionReasonSchema = reasonFields.refine(needsPremise, noteProblem);
// On edit, the id of a reason being kept; omitted for a new one.
export const editDecisionReasonSchema = reasonFields.extend({ id: id.optional() }).refine(needsPremise, noteProblem);

// A decision links a premise at most once (FR-29).
export const linksEachPremiseOnce = (reasons: readonly { premise?: number | null }[]) => {
  const numbers = reasons.flatMap((reason) => (reason.premise == null ? [] : [reason.premise]));
  return new Set(numbers).size === numbers.length;
};
export const PREMISE_ONCE = { message: "Each premise can be linked once." };

const answerFields = { number: premiseNumberSchema, answer: z.enum(PREMISE_NOTICE_ANSWERS), note: text(PREMISE_NOTE_MAX).optional() };
const noteMatches = (value: { answer: PremiseNoticeAnswer; note?: string }) => (value.answer === "RELIED") === (value.note !== undefined);
const answerProblem = { message: "Say why it is still right to rely on this.", path: ["note"] };
export const premiseAnswerSchema = z.object(answerFields).strict().refine(noteMatches, answerProblem);
export const premiseAnswersSchema = z.array(premiseAnswerSchema).max(PREMISE_ANSWERS_MAX)
  .refine((answers) => new Set(answers.map((answer) => answer.number)).size === answers.length, { message: "Each notice can be answered once." });

// One entry of GET /api/premises/match: what the browser matches against and
// what a notice says. Published, matchingOn, no open finding, past its hold (FR-63).
const words = z.array(z.string().min(1).max(100)).max(60);
export const premiseEntrySchema = z.object({
  number: premiseNumberSchema,
  statement: z.string(),
  kind: z.enum(PREMISE_KINDS),
  answer: z.enum(PREMISE_ANSWERS),
  // Days, 2026-04-30. since is null when no source gives the day; seenOn is then the day we saw it.
  since: z.string().nullable(),
  until: z.string().nullable(),
  seenOn: z.string().nullable().optional(),
  // "Node 20 no longer gets security fixes", without a full stop.
  notice: z.string(),
  // A name ("MDEx") or a whole sentence.
  instead: z.string().nullable(),
  // For a license: the first version it covers, and what keeps the old one.
  brokenFrom: z.string().nullable().optional(),
  holdsWhen: z.string().nullable().optional(),
  sourceUrl: httpsUrl,
  sourceName: z.string(),
  match: z.object({
    names: words.optional(),
    version: z.string().max(20).optional(),
    ids: words.optional(),
    context: words.optional(),
    claim: words.optional(),
  }),
});
export const premiseListSchema = z.object({ entries: z.array(premiseEntrySchema) });
export type PremiseEntry = z.infer<typeof premiseEntrySchema>;
export type PremiseList = z.infer<typeof premiseListSchema>;

// ---------------------------------------------------------------------------
// Decisions (the decision and reasons routers)
// ---------------------------------------------------------------------------

const decision = z.object({ workspaceId: id, decisionId: id });

export const linkPremiseInputSchema = decision.extend({
  expectedVersion: version,
  number: premiseNumberSchema,
  // An existing reason, or the text of a new one.
  assumptionId: id.optional(),
  text: text(300).optional(),
  // Only for a decided decision and a premise that is no longer true (FR-31):
  // true is "Link and reopen the decision", false is "Link only".
  reopen: z.boolean().optional(),
}).refine((value) => (value.assumptionId === undefined) !== (value.text === undefined), { message: "Choose a reason, or write a new one.", path: ["text"] });

export const unlinkPremiseInputSchema = decision.extend({ expectedVersion: version, assumptionId: id });
export const keepDecisionInputSchema = decision.extend({ expectedVersion: version, reason: text(KEEP_REASON_MAX) });
export const answerNoticeInputSchema = decision.extend({ expectedVersion: version, ...answerFields }).refine(noteMatches, answerProblem);
export const recheckPremisesInputSchema = decision;

export const listReasonsInputSchema = z.object({
  workspaceId: id,
  gaveWay: z.boolean().optional(),
  cursor: id.optional(),
  take: z.number().int().min(1).max(100).default(30),
});

// A premise as a reason or a notice shows it (FR-32).
export type PremiseRef = { number: number; statement: string; answer: PremiseAnswer; changedOn: Date | null };
// A linked reason on a record.
export type ReasonPremise = PremiseRef & { sourceUrl: string; sourceName: string };
// A notice on a record (FR-68), with all that its words are made from. id is
// null for one that recheck found and nothing has saved yet.
export type DecisionNoticeView = {
  id: string | null;
  field: string;
  matched: string;
  premise: Omit<PremiseEntry, "match">;
  answer: PremiseNoticeAnswer | null;
  note: string | null;
  answeredById: string | null;
  answeredBy: string | null;
  answeredAt: Date | null;
};
export type ReasonsPage = {
  items: { id: string; text: string; state: "HOLDING" | "FAILED"; acknowledged: boolean; premise: PremiseRef | null; decisions: { id: string; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED"; reopened: boolean }[] }[];
  nextCursor: string | null;
};

// ---------------------------------------------------------------------------
// The register (public)
// ---------------------------------------------------------------------------

export const searchPremisesInputSchema = z.object({
  query: z.string().trim().max(100).optional(),
  answer: z.enum(PREMISE_ANSWERS).optional(),
  // The last number already shown.
  cursor: premiseNumberSchema.optional(),
  take: z.number().int().min(1).max(100).default(30),
});
export const premiseByNumberInputSchema = z.object({ number: premiseNumberSchema });
export const premiseUseTargetsInputSchema = z.object({
  query: z.string().trim().max(100).optional(),
  cursor: id.optional(),
  take: z.number().int().min(1).max(50).default(20),
});

// Never who confirmed it, a finding's values, or how many decisions rest on
// it (FR-9). A test in A7 compares the keys with a fixed list.
export type PublicPremiseRow = {
  number: number;
  statement: string;
  answer: PremiseAnswer;
  kind: PremiseKind;
  changedOn: Date | null;
  // The day we saw it, when no source gives the day it changed.
  seenOn: string | null;
};
// The same in the public pages' list, with its source (FR-2).
export type PublicPremiseFact = PublicPremiseRow & {
  sourceUrl: string;
  sourceName: string;
  // When a person last confirmed the answer: published it, changed it or corrected it.
  confirmedOn: Date;
};
export type PublicPremiseFactPage = Omit<PublicPremisePage, "items"> & { items: PublicPremiseFact[] };
export type PublicPremise = PublicPremiseFact & {
  why: string;
  holdsWhen: string | null;
  ifYouReliedOnIt: string;
  instead: string | null;
  checkKind: "REPO_LICENSE" | "END_DATE" | "NPM_DEPRECATED" | "REPO_ARCHIVED" | null;
  // The day its support ends, for a premise that holds until a date.
  until: string | null;
  lastCheckedAt: Date | null;
  // The day an open finding was made: "A person is looking at it."
  findingSince: Date | null;
  history: { on: string; text: string; sourceUrl: string; answer: PremiseAnswer | null; corrected: { on: Date; reason: string } | null }[];
};
export type PublicPremisePage = { items: PublicPremiseRow[]; total: number; nextCursor: number | null };
export type PremiseUseTarget = { workspaceId: string; workspaceName: string; decisionId: string; question: string; status: "PROPOSED" | "DECIDED" };
export type PremiseUseTargetPage = { items: PremiseUseTarget[]; nextCursor: string | null };

// ---------------------------------------------------------------------------
// The curator (FR-17 to FR-28, FR-72)
// ---------------------------------------------------------------------------

const changeFields = { changedOn: pastDay, summary: text(300), sourceUrl: httpsUrl };
export const premiseFindingInputSchema = z.object({ findingId: id });
export const confirmFindingInputSchema = z.object({ findingId: id, ...changeFields });
export const rejectFindingInputSchema = z.object({ findingId: id, reason: z.enum(PREMISE_REJECT_REASONS), note: text(PREMISE_NOTE_MAX).optional() });
// The new answer is sent, so a second press cannot turn it back.
export const changePremiseInputSchema = z.object({ number: premiseNumberSchema, answer: z.enum(PREMISE_ANSWERS), ...changeFields });
export const correctChangeInputSchema = z.object({ changeId: id, reason: z.string().trim().min(CORRECTION_MIN).max(1000) });
// contentHash is the text the curator read: a draft imported again since then is refused.
export const publishPremiseInputSchema = z.object({ number: premiseNumberSchema, contentHash: z.string().min(1).max(128) });
export const sendBackPremiseInputSchema = z.object({ number: premiseNumberSchema, note: text(1000) });
export const setPremiseMatchingInputSchema = z.object({ number: premiseNumberSchema, on: z.boolean() });

// Everything that becomes public, so the curator reads what they publish.
export type PremiseDraft = {
  number: number;
  statement: string;
  answer: PremiseAnswer;
  contentHash: string;
  // True for a new text of a premise that is already public; changed then names its parts ("the quotes").
  published: boolean;
  changed: string[];
  kind: PremiseKind;
  notice: string;
  sourceUrl: string;
  sourceName: string;
  changedOn: Date | null;
  seenOn: string | null;
  until: string | null;
  why: string;
  holdsWhen: string | null;
  ifYouReliedOnIt: string;
  instead: string | null;
  history: { on: string; text: string; sourceUrl: string }[];
  evidence: { quote: string; url: string }[];
  sentBack: { on: Date; note: string } | null;
  // Why it cannot be published yet, or null.
  blocked: string | null;
};
// skipped: numbers whose file has another statement. A new statement needs a new number.
export type PremiseImportResult = { added: number; updated: number; skipped: number[] };
export type PremiseFindingRow = { id: string; number: number; statement: string; createdAt: Date };
// fanOutAt and undoable drive "Decisions reopen at 14:32" and Undo or Correct (FR-23).
export type PremiseChangeResult = { changeId: string; number: number; answer: PremiseAnswer; fanOutAt: Date; undoable: boolean };
// Two counts and nothing else about workspaces (FR-20).
export type PremiseImpact = { decisions: number; workspaces: number };
export type PremiseFindingView = PremiseFindingRow & {
  status: "OPEN" | "CONFIRMED" | "REJECTED";
  settledAt: Date | null;
  rejectReason: PremiseRejectReason | null;
  // Confirmed, and taken back since.
  corrected: boolean;
  // One plain sentence, and what to offer in Confirm.
  whatChanged: string;
  before: string;
  observed: string;
  answer: PremiseAnswer;
  answerIfConfirmed: PremiseAnswer;
  impact: PremiseImpact;
  suggestion: { changedOn: string; summary: string; sourceUrl: string };
  sourceUrl: string;
  compareUrl: string | null;
  change: PremiseChangeResult | null;
  // For the closed "Technical details".
  details: Record<string, string>;
};
export type PremiseQueue = { findings: PremiseFindingRow[]; drafts: number; published: number };
export type CuratedPremise = {
  number: number;
  statement: string;
  answer: PremiseAnswer;
  changedOn: Date | null;
  sourceUrl: string;
  matchingOn: boolean;
  // Two counts, without text, name or workspace (FR-72). Null until enough were answered.
  notices: { answered: number; notAbout: number } | null;
  // The latest change that was not corrected.
  lastChange: PremiseChangeResult | null;
  // Why its answer cannot be changed by hand now, or null.
  blocked: string | null;
};

export type DecisionReasonInput = z.infer<typeof decisionReasonSchema>;
export type EditDecisionReasonInput = z.infer<typeof editDecisionReasonSchema>;
export type PremiseAnswerInput = z.infer<typeof premiseAnswerSchema>;
export type LinkPremiseInput = z.infer<typeof linkPremiseInputSchema>;
export type UnlinkPremiseInput = z.infer<typeof unlinkPremiseInputSchema>;
export type KeepDecisionInput = z.infer<typeof keepDecisionInputSchema>;
export type AnswerNoticeInput = z.infer<typeof answerNoticeInputSchema>;
export type ListReasonsInput = z.infer<typeof listReasonsInputSchema>;
export type SearchPremisesInput = z.infer<typeof searchPremisesInputSchema>;
export type PremiseUseTargetsInput = z.infer<typeof premiseUseTargetsInputSchema>;
export type ConfirmFindingInput = z.infer<typeof confirmFindingInputSchema>;
export type RejectFindingInput = z.infer<typeof rejectFindingInputSchema>;
export type ChangePremiseInput = z.infer<typeof changePremiseInputSchema>;
export type CorrectChangeInput = z.infer<typeof correctChangeInputSchema>;
export type PublishPremiseInput = z.infer<typeof publishPremiseInputSchema>;
export type SendBackPremiseInput = z.infer<typeof sendBackPremiseInputSchema>;
export type SetPremiseMatchingInput = z.infer<typeof setPremiseMatchingInputSchema>;
