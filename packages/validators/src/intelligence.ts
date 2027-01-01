import { z } from "zod";

import { DECISION_TYPES, type DecisionType } from "./decision-templates";

const id = z.string().cuid();

// Intelligence (H6 TDD, APIs; FRD FR-1 to FR-49): inputs, the output types
// the UI rows build against, and the model-facing schemas whose elements cite
// source ids. Model output is plain text: no Markdown, HTML or links (FR-12).

// ---------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------

export const AI_FEATURES = ["CATCH_UP", "ASK", "DRAFT", "CHECK", "DIGEST"] as const;
export const AI_OUTCOMES = ["OK", "NOT_FOUND", "CACHED", "LIMITED", "BUSY", "UNAVAILABLE", "INVALID", "ERROR"] as const;
export const AI_RATINGS = ["HELPFUL", "NOT_HELPFUL"] as const;
export const AI_FEEDBACK_REASONS = ["WRONG", "MISSING_SOURCE", "NOT_USEFUL", "OTHER"] as const;
export const CHECK_VERDICTS = ["DUPLICATE", "CONTRADICTS", "RELATED", "UNRELATED"] as const;
export const AI_TERMS = ["free", "paid"] as const;

// FR-1: exactly one state per entry point. "limited" carries which limit.
export const AI_STATE_CODES = ["ready", "not_configured", "off", "paused", "hidden", "limited", "busy"] as const;
export const AI_LIMITS = ["user", "workspace", "app"] as const;

// Source types a pack can hold (FR-13, FR-14). TASK joins after H5 row 2.
export const SOURCE_TYPES = ["decision", "discussion", "comment", "message", "page"] as const;

export type AiFeature = (typeof AI_FEATURES)[number];
export type AiOutcome = (typeof AI_OUTCOMES)[number];
export type AiRating = (typeof AI_RATINGS)[number];
export type AiFeedbackReason = (typeof AI_FEEDBACK_REASONS)[number];
export type CheckVerdict = (typeof CHECK_VERDICTS)[number];
export type AiTerms = (typeof AI_TERMS)[number];
export type AiStateCode = (typeof AI_STATE_CODES)[number];
export type AiLimit = (typeof AI_LIMITS)[number];
export type SourceType = (typeof SOURCE_TYPES)[number];

// FR-1, FR-5, FR-6. retryAfterMs for busy; limit and resetsAt for limited.
export type AiState = {
  state: AiStateCode;
  terms: AiTerms;
  retryAfterMs?: number;
  limit?: AiLimit;
  resetsAt?: string;
};

// intelligence.state: the state plus what the member has left today.
export type AiStateView = AiState & {
  workspaceName: string;
  canManage: boolean;
  left: { user: number; workspace: number; userLimit: number; workspaceLimit: number };
};

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const ASK_QUESTION_MIN = 3;
export const ASK_QUESTION_MAX = 500;
export const SIMILAR_QUESTION_MIN = 12;

export const workspaceInputSchema = z.object({ workspaceId: id });

export const intelligenceStateInputSchema = workspaceInputSchema;
export const intelligenceTouchInputSchema = workspaceInputSchema;
export const intelligenceSettingsInputSchema = workspaceInputSchema;

export const setAiEnabledInputSchema = z.object({
  workspaceId: id,
  enabled: z.boolean(),
  // Turning on (or accepting new terms) needs the acknowledgement (FR-2, FR-3).
  acceptTerms: z.boolean().optional(),
}).refine((value) => !value.enabled || value.acceptTerms === true, { path: ["acceptTerms"], message: "Check the box to confirm you understand how AI works in Commons." });

export const aiUsageInputSchema = z.object({ workspaceId: id, days: z.number().int().min(1).max(14).default(14) });

// usageId is a BigInt in the database; it travels as a decimal string.
export const usageIdSchema = z.string().regex(/^\d{1,19}$/, "Unknown AI output.");

export const aiFeedbackInputSchema = z.object({
  usageId: usageIdSchema,
  rating: z.enum(AI_RATINGS),
  reason: z.enum(AI_FEEDBACK_REASONS).optional(),
});

export const CATCH_UP_WINDOWS = ["visit", "day", "3days", "week"] as const;
export type CatchUpWindow = (typeof CATCH_UP_WINDOWS)[number];
export const catchUpWindowSchema = z.enum(CATCH_UP_WINDOWS);

export const catchUpHomeCardsInputSchema = z.object({}).optional();
export const catchUpChangesInputSchema = z.object({ workspaceId: id, window: catchUpWindowSchema.default("visit") });
export const catchUpCachedBriefInputSchema = catchUpChangesInputSchema;
export const catchUpBriefInputSchema = catchUpChangesInputSchema;
export const markCaughtUpInputSchema = workspaceInputSchema;

export const ASK_SCOPE_KINDS = ["decision", "page", "channel"] as const;
export type AskScopeKind = (typeof ASK_SCOPE_KINDS)[number];
export const askScopeSchema = z.object({ kind: z.enum(ASK_SCOPE_KINDS), id });
export type AskScope = z.infer<typeof askScopeSchema>;

export const askInputSchema = z.object({
  workspaceId: id,
  question: z.string().trim().min(ASK_QUESTION_MIN, "Ask a question of at least 3 characters.").max(ASK_QUESTION_MAX),
  scope: askScopeSchema.optional(),
});

export const DRAFT_SOURCE_KINDS = ["discussion", "message", "page", "selection"] as const;
export type DraftSourceKind = (typeof DRAFT_SOURCE_KINDS)[number];
export const DRAFT_SELECTION_BLOCKS_MAX = 200;
export const draftSourceSchema = z.object({
  kind: z.enum(DRAFT_SOURCE_KINDS),
  id,
  // A selection's blocks in the page (FR-32).
  blockIds: z.array(z.string().min(1).max(64)).min(1).max(DRAFT_SELECTION_BLOCKS_MAX).optional(),
}).refine((value) => value.kind !== "selection" || Boolean(value.blockIds?.length), { path: ["blockIds"], message: "Select some text first." });
export type DraftSource = z.infer<typeof draftSourceSchema>;

export const draftCreateInputSchema = z.object({ workspaceId: id, source: draftSourceSchema });

export const similarDecisionsInputSchema = z.object({
  workspaceId: id,
  question: z.string().trim().max(240),
  outcome: z.string().trim().max(5000).optional(),
  excludeId: id.optional(),
});

export const checkDraftInputSchema = z.object({
  workspaceId: id,
  question: z.string().trim().min(1).max(240),
  outcome: z.string().trim().max(5000).optional(),
  rationale: z.string().trim().max(5000).optional(),
  type: z.enum(DECISION_TYPES).default("GENERAL"),
  // Set when finalizing (or editing) a saved proposal.
  decisionId: id.optional(),
});

export const checkDecisionInputSchema = z.object({ workspaceId: id, decisionId: id });
export const listChecksInputSchema = z.object({ workspaceId: id, decisionId: id });
export const checkIdSchema = z.string().min(1).max(64);
export const dismissCheckInputSchema = z.object({ workspaceId: id, checkId: checkIdSchema });

// decision.create, decision.finalize and the H3 and H4 promote paths (FR-35, FR-39).
export const DECISION_CHECK_CHOICES = ["link", "anyway", "replace"] as const;
export type DecisionCheckChoice = (typeof DECISION_CHECK_CHOICES)[number];
export const decisionCheckChoiceSchema = z.object({ checkId: checkIdSchema, choice: z.enum(DECISION_CHECK_CHOICES) });
export type DecisionCheckChoiceInput = z.infer<typeof decisionCheckChoiceSchema>;
export const aiDraftTokenSchema = z.string().min(20).max(512);

export type SetAiEnabledInput = z.infer<typeof setAiEnabledInputSchema>;
export type AiUsageInput = z.infer<typeof aiUsageInputSchema>;
export type AiFeedbackInput = z.infer<typeof aiFeedbackInputSchema>;
export type CatchUpChangesInput = z.infer<typeof catchUpChangesInputSchema>;
export type AskInput = z.infer<typeof askInputSchema>;
export type DraftCreateInput = z.infer<typeof draftCreateInputSchema>;
export type SimilarDecisionsInput = z.infer<typeof similarDecisionsInputSchema>;
export type CheckDraftInput = z.infer<typeof checkDraftInputSchema>;
export type CheckDecisionInput = z.infer<typeof checkDecisionInputSchema>;
export type ListChecksInput = z.infer<typeof listChecksInputSchema>;
export type DismissCheckInput = z.infer<typeof dismissCheckInputSchema>;

// ---------------------------------------------------------------------------
// Output types (UI rows build against these before the services exist)
// ---------------------------------------------------------------------------

// A cited source as shown: numbered from 1, with a Commons-built link (FR-11).
export type SourceView = {
  n: number;
  type: SourceType;
  title: string;
  place: string;
  date: string;
  href: string;
  author: string | null;
};

// A paragraph, bullet, field or verdict with the numbers of its sources.
export type CitedText = { text: string; cites: number[] };

// FR-15: built from the database, never from model text.
export type DecisionCardView = {
  id: string;
  number: number | null;
  question: string;
  type: DecisionType;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  owner: string | null;
  decidedAt: string | null;
  reason: string | null;
  dissentCount: number;
  replacedBy: { id: string; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" } | null;
  aiAssisted: boolean;
  href: string;
};

export type AiAnswerStatus = "ANSWERED" | "PARTIAL" | "NOT_FOUND";

export type AskAnswer = {
  status: AiAnswerStatus;
  paragraphs: CitedText[];
  followUps: string[];
  cards: DecisionCardView[];
  sources: SourceView[];
  // FR-30: readable private sources left out on free terms.
  skippedPrivate: number;
  usageId: string | null;
  cached: boolean;
};

export const CHANGE_SECTIONS = ["decisions", "discussions", "channels", "direct", "pages", "tasks"] as const;
export type ChangeSectionKey = (typeof CHANGE_SECTIONS)[number];

export type ChangeItem = {
  key: string;
  section: ChangeSectionKey;
  // decision.proposed, discussion.busy, channel.messages, page.edited, …
  kind: string;
  title: string;
  detail: string | null;
  href: string;
  at: string;
  count: number;
  mentions: number;
  actor: string | null;
  // False for private sources on free terms: listed, never sent (FR-21).
  eligible: boolean;
};

export type ChangeSection = { key: ChangeSectionKey; title: string; items: ChangeItem[] };

export type CatchUpChanges = {
  window: CatchUpWindow;
  from: string;
  to: string;
  capped: boolean;
  total: number;
  sections: ChangeSection[];
};

export type CatchUpHomeCard = { workspaceId: string; workspaceName: string; count: number; since: string };

export type CatchUpBrief = {
  headline: CitedText;
  sections: { title: string; bullets: CitedText[] }[];
  sources: SourceView[];
  changeCount: number;
  sourceHash: string;
  createdAt: string;
  usageId: string | null;
};

export type CachedBriefView = { brief: CatchUpBrief | null; newSince: number };

export type BriefResult =
  | { status: "ok"; brief: CatchUpBrief; cached: boolean }
  | { status: "too_little"; changeCount: number }
  | { status: "not_found" };

export type DisagreementView = { who: CitedText; why: CitedText };

export type DecisionDraft = {
  question: CitedText | null;
  type: DecisionType;
  outcome: CitedText | null;
  rationale: CitedText | null;
  alternatives: CitedText[];
  followUps: CitedText[];
  openQuestions: CitedText[];
  disagreement: DisagreementView[];
};

export type DraftResult = {
  draft: DecisionDraft;
  // Form values per the decision type's fields (lib/intelligence/draft-fields.ts).
  fields: Record<string, string>;
  sources: SourceView[];
  sourceCount: number;
  aiDraftToken: string;
  usageId: string | null;
  cached: boolean;
  // Where Use this draft opens the create flow (FR-34): the discussion's
  // form, the message's promote dialog, or the page's propose dialog with the
  // block and quote the decision keeps. null when a page has no saved block yet.
  target: DraftTarget | null;
};

export type DraftTarget =
  | { kind: "discussion"; discussionId: string }
  | { kind: "message"; conversationId: string; messageId: string }
  | { kind: "page"; pageId: string; blockId: string; quote: string };

export type SimilarDecision = {
  id: string;
  number: number | null;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  decidedAt: string | null;
  href: string;
};

export type CheckVerdictView = {
  id: string | null;
  candidate: SimilarDecision & { owner: string | null; dissentCount: number; outcome: string | null };
  verdict: CheckVerdict;
  reason: string;
  cites: number[];
  acknowledged: boolean;
  dismissed: boolean;
};

export type CheckDraftResult = {
  checkId: string | null;
  verdicts: CheckVerdictView[];
  candidates: number;
  sources: SourceView[];
};

export type DecisionChecksView = {
  checkedAt: string | null;
  checkedVersion: number | null;
  currentVersion: number;
  candidates: number;
  verdicts: CheckVerdictView[];
  dismissed: number;
  similar: SimilarDecision[];
  aiReady: boolean;
};

export type UsageDay = { day: string; feature: AiFeature; requests: number };

export type UsageSummary = {
  today: { requests: number; limit: number };
  days: UsageDay[];
  helpfulShare: number | null;
  ratings: number;
};

export type AiSettingsView = {
  state: AiState;
  enabled: boolean;
  termsVersion: string | null;
  currentTermsVersion: string;
  changedBy: string | null;
  changedAt: string | null;
  disclosure: string[];
  canManage: boolean;
  configured: boolean;
};

// ---------------------------------------------------------------------------
// Model-facing schemas: every element cites source ids ("S1", "S2", …)
// ---------------------------------------------------------------------------

const sourceIds = z.array(z.string().max(8)).max(20);
const cited = (max: number) => z.object({ text: z.string().max(max), sources: sourceIds });

export const askOutputSchema = z.object({
  status: z.enum(["ANSWERED", "PARTIAL", "NOT_FOUND"]),
  paragraphs: z.array(cited(600)).max(4),
  followUps: z.array(z.string().max(120)).max(3),
});

export const BRIEF_SECTION_TITLES = ["Decisions", "Discussions", "Channels", "Pages", "Tasks"] as const;
export const briefOutputSchema = z.object({
  headline: cited(160),
  sections: z.array(z.object({ title: z.enum(BRIEF_SECTION_TITLES), bullets: z.array(cited(240)).max(5) })).max(4),
});

export const draftOutputSchema = z.object({
  question: cited(200).nullable(),
  type: z.enum(DECISION_TYPES),
  outcome: cited(1000).nullable(),
  rationale: cited(2000).nullable(),
  alternatives: z.array(cited(200)).max(8),
  followUps: z.array(cited(200)).max(8),
  openQuestions: z.array(cited(200)).max(8),
  disagreement: z.array(z.object({ who: z.string().max(120), why: z.string().max(300), sources: sourceIds })).max(5),
});

export const checkOutputSchema = z.object({
  verdicts: z.array(z.object({
    candidate: z.string().max(8),
    verdict: z.enum(CHECK_VERDICTS),
    reason: z.string().max(240),
    sources: sourceIds,
  })).max(12),
});

export const digestBriefOutputSchema = z.object({
  sentences: z.array(cited(240)).max(4),
});

export type AskOutput = z.infer<typeof askOutputSchema>;
export type BriefOutput = z.infer<typeof briefOutputSchema>;
export type DraftOutput = z.infer<typeof draftOutputSchema>;
export type CheckOutput = z.infer<typeof checkOutputSchema>;
export type DigestBriefOutput = z.infer<typeof digestBriefOutputSchema>;
