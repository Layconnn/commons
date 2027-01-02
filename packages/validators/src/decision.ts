import { z } from "zod";

import {
  columnTemplateKeys,
  DECISION_TYPES,
  requiredTemplateKey,
  TEMPLATE_FIELD_MAX,
  templateFieldProblems,
  type DecisionType,
} from "./decision-templates";
import { attachmentIdsSchema } from "./files";
import { aiDraftTokenSchema, decisionCheckChoiceSchema } from "./intelligence";
import {
  decisionReasonSchema,
  editDecisionReasonSchema,
  linksEachPremiseOnce,
  PREMISE_ONCE,
  premiseAnswersSchema,
  premiseNumberSchema,
} from "./premise";

export * from "./decision-templates";

const id = z.string().cuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => text(max).optional();

// ---------------------------------------------------------------------------
// Signature depth fields (H2 FRD, FR-13 to FR-22, FR-26)
// ---------------------------------------------------------------------------

export const DECISION_CONFIDENCES = ["LOW", "MEDIUM", "HIGH"] as const;
export const DECISION_REVERSIBILITIES = ["EASY", "COSTLY", "ONE_WAY"] as const;
export const ASSUMPTION_STATES = ["HOLDING", "FAILED"] as const;
export const DECISION_STATUSES = ["PROPOSED", "DECIDED", "SUPERSEDED"] as const;
export type DecisionConfidence = (typeof DECISION_CONFIDENCES)[number];
export type DecisionReversibility = (typeof DECISION_REVERSIBILITIES)[number];
export type AssumptionState = (typeof ASSUMPTION_STATES)[number];
export type DecisionStatusValue = (typeof DECISION_STATUSES)[number];
// Assumptions, called reasons in Public Premises: at most ten a decision.
export const DECISION_ASSUMPTIONS_MAX = 10;

// Badge text (FRD, States and copy): never colour alone (FR-19).
export const CONFIDENCE_LABELS: Record<DecisionConfidence, string> = {
  LOW: "Low confidence",
  MEDIUM: "Medium confidence",
  HIGH: "High confidence",
};
export const REVERSIBILITY_LABELS: Record<DecisionReversibility, string> = {
  EASY: "Easy to undo",
  COSTLY: "Costly to undo",
  ONE_WAY: "One-way door",
};

export const decisionTypeSchema = z.enum(DECISION_TYPES);
export const decisionConfidenceSchema = z.enum(DECISION_CONFIDENCES);
export const decisionReversibilitySchema = z.enum(DECISION_REVERSIBILITIES);

// A calendar day, "2027-03-31". The server stores it at 00:00 UTC of that day.
export const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-31.").refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}, "Choose a real date.");

// Template fields of a type (key -> text). Keys are checked against the type
// by refineTemplate below and again on the server (unknown keys refused).
export const templateFieldsSchema = z.record(z.string().min(1).max(40), z.string().max(TEMPLATE_FIELD_MAX))
  .refine((fields) => Object.keys(fields).length <= 10, "Too many template fields.");

// Options matrix (FR-17): 2 to 8 options, 1 to 10 criteria weighted 1 to 5,
// each option scored 1 to 5 per criterion. Totals are computed on the server
// (lib/options-matrix.ts) and never read from the client.
export const MATRIX_LIMITS = {
  minOptions: 2,
  maxOptions: 8,
  minCriteria: 1,
  maxCriteria: 10,
  minWeight: 1,
  maxWeight: 5,
  minScore: 1,
  maxScore: 5,
} as const;

const matrixId = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const matrixCriterionSchema = z.object({
  id: matrixId,
  label: text(120),
  weight: z.number().int().min(MATRIX_LIMITS.minWeight).max(MATRIX_LIMITS.maxWeight),
}).strict();
const matrixOptionSchema = z.object({
  id: matrixId,
  label: text(200),
  scores: z.record(matrixId, z.number().int().min(MATRIX_LIMITS.minScore).max(MATRIX_LIMITS.maxScore)),
}).strict();

export const optionsMatrixSchema = z.object({
  criteria: z.array(matrixCriterionSchema).min(MATRIX_LIMITS.minCriteria).max(MATRIX_LIMITS.maxCriteria),
  options: z.array(matrixOptionSchema).min(MATRIX_LIMITS.minOptions).max(MATRIX_LIMITS.maxOptions),
  chosenOptionId: matrixId.nullable(),
}).strict().superRefine((matrix, ctx) => {
  const criterionIds = matrix.criteria.map((criterion) => criterion.id);
  if (new Set(criterionIds).size !== criterionIds.length) ctx.addIssue({ code: "custom", path: ["criteria"], message: "Each criterion needs its own id." });
  const optionIds = matrix.options.map((option) => option.id);
  if (new Set(optionIds).size !== optionIds.length) ctx.addIssue({ code: "custom", path: ["options"], message: "Each option needs its own id." });
  matrix.options.forEach((option, index) => {
    const scored = Object.keys(option.scores);
    if (scored.length !== criterionIds.length || !criterionIds.every((criterionId) => criterionId in option.scores)) {
      ctx.addIssue({ code: "custom", path: ["options", index, "scores"], message: "Score this option on every criterion." });
    }
  });
  if (matrix.chosenOptionId !== null && !optionIds.includes(matrix.chosenOptionId)) {
    ctx.addIssue({ code: "custom", path: ["chosenOptionId"], message: "Choose one of the options." });
  }
});

export type OptionsMatrix = z.infer<typeof optionsMatrixSchema>;

type TemplateDraft = {
  type?: DecisionType;
  templateFields?: Record<string, string> | null;
  rationale?: string | null;
  alternatives?: string | null;
  followUp?: string | null;
};

// The checks a type puts on the fields: known template keys only, no text in
// a column the type has no place for, and (when asked) its required field.
function refineTemplate(value: TemplateDraft, ctx: z.RefinementCtx, options: { requireKey: boolean }) {
  const type = value.type ?? "GENERAL";
  for (const problem of templateFieldProblems(type, value.templateFields)) {
    ctx.addIssue({ code: "custom", path: ["templateFields", problem.key], message: problem.message });
  }
  const columns = new Set<string>(columnTemplateKeys(type));
  for (const key of ["rationale", "alternatives", "followUp"] as const) {
    if (value[key] && !columns.has(key)) ctx.addIssue({ code: "custom", path: [key], message: "This type has no such field." });
  }
  const required = requiredTemplateKey(type);
  if (options.requireKey && required && !value.templateFields?.[required]?.trim()) {
    ctx.addIssue({ code: "custom", path: ["templateFields", required], message: "This field is required." });
  }
}

// The create fields without cross-field checks, for forms that pick from them
// (a refined schema cannot be picked or extended).
export const createDecisionFieldsSchema = z.object({
  workspaceId: id,
  // Exactly one source (real time TDD, APIs): a discussion (optionally one of
  // its comments), a message, or a poll.
  sourceDiscussionId: id.optional(),
  question: text(240),
  outcome: optionalText(5000),
  rationale: optionalText(5000),
  alternatives: optionalText(5000),
  followUp: optionalText(2000),
  attachmentIds: attachmentIdsSchema.optional(),
  idempotencyKey: z.string().trim().min(8).max(128),
  // Signature depth (H2). All optional: without them a decision is GENERAL
  // and owned by its creator.
  type: decisionTypeSchema.optional(),
  templateFields: templateFieldsSchema.optional(),
  optionsMatrix: optionsMatrixSchema.optional(),
  confidence: decisionConfidenceSchema.optional(),
  reversibility: decisionReversibilitySchema.optional(),
  ownerId: id.optional(),
  revisitAt: dateOnlySchema.optional(),
  // null turns the outcome review off; omitted, finalizing sets 90 days.
  outcomeReviewAt: dateOnlySchema.nullable().optional(),
  // Promoted from a comment or a selection in it (FR-1, FR-2).
  sourceCommentId: id.optional(),
  sourceQuote: text(1000).optional(),
  // Real time (H3 FR-26, FR-39, FR-49): promoted from a message (or a
  // selection in it), or converted from a poll.
  sourceMessageId: id.optional(),
  sourcePollId: id.optional(),
  // Knowledge (H4 FR-30, FR-66): proposed from a page, with the block the
  // quote came from (sourceQuote, required for a page).
  sourcePageId: id.optional(),
  sourcePageBlockId: z.string().min(1).max(64).optional(),
  // Intelligence (H6 FR-35, FR-39): the token of an AI draft this proposal
  // started from (sets aiAssisted only when it verifies for this member and
  // source), and the choice made in the check dialog.
  aiDraftToken: aiDraftTokenSchema.optional(),
  check: decisionCheckChoiceSchema.optional(),
  // Enterprise (H7 FR-12): the owning team, an active team of the workspace.
  teamId: id.optional(),
  // Public Premises (FR-57 to FR-62): what the decision rests on, and the
  // answers to notices that no reason carries.
  reasons: z.array(decisionReasonSchema).max(DECISION_ASSUMPTIONS_MAX).refine(linksEachPremiseOnce, PREMISE_ONCE).optional(),
  premiseAnswers: premiseAnswersSchema.optional(),
});

// How many sources a create names; exactly one is allowed.
export function decisionSourceCount(value: { sourceDiscussionId?: string; sourceMessageId?: string; sourcePollId?: string; sourcePageId?: string }) {
  return [value.sourceDiscussionId, value.sourceMessageId, value.sourcePollId, value.sourcePageId].filter(Boolean).length;
}

export const createDecisionInputSchema = createDecisionFieldsSchema.superRefine((value, ctx) => {
  refineTemplate(value, ctx, { requireKey: true });
  if (decisionSourceCount(value) !== 1) ctx.addIssue({ code: "custom", path: ["sourceDiscussionId"], message: "A decision comes from one discussion, message, poll or page." });
  if (value.sourceCommentId && !value.sourceDiscussionId) ctx.addIssue({ code: "custom", path: ["sourceCommentId"], message: "A comment needs its discussion." });
  if (value.sourceQuote && !value.sourceCommentId && !value.sourceMessageId && !value.sourcePageId) ctx.addIssue({ code: "custom", path: ["sourceQuote"], message: "A quote needs the comment, message or page it came from." });
  if (value.sourcePageId && (!value.sourcePageBlockId || !value.sourceQuote)) ctx.addIssue({ code: "custom", path: ["sourcePageBlockId"], message: "A decision from a page needs its block and quote." });
  if (value.sourcePageBlockId && !value.sourcePageId) ctx.addIssue({ code: "custom", path: ["sourcePageBlockId"], message: "A block needs its page." });
});

export const decisionByIdInputSchema = z.object({
  workspaceId: id,
  decisionId: id,
});

// Health slices (FR-35), each opening a filtered decision list.
// "decided-no-plan" (work FRD, FR-24): decided more than 7 days ago, not
// superseded, not a Policy, and no task serves it.
export const DECISION_HEALTH_FILTERS = ["overdue-revisit", "waiting-review", "failed-assumption", "outcome-due", "no-owner", "decided-no-plan"] as const;
export type DecisionHealthFilter = (typeof DECISION_HEALTH_FILTERS)[number];

// The filters the decision list, timeline and graph share (FR-34). Their
// address form is lib/decision-filters.ts; this is the server's input.
export const decisionFiltersSchema = z.object({
  type: decisionTypeSchema.optional(),
  // A member's id, or "none" for decisions with no owner.
  owner: z.union([id, z.literal("none")]).optional(),
  status: z.enum(DECISION_STATUSES).optional(),
  confidence: decisionConfidenceSchema.optional(),
  health: z.enum(DECISION_HEALTH_FILTERS).optional(),
  // Enterprise (H7 FR-12): a team's id, or "none" for decisions no team owns.
  team: z.union([id, z.literal("none")]).optional(),
});
export type DecisionFilters = z.infer<typeof decisionFiltersSchema>;

export const listDecisionsInputSchema = decisionFiltersSchema.extend({
  workspaceId: id,
  // Proposals where the viewer's review is still pending (decision reviews, FR-12).
  waitingForMe: z.boolean().optional(),
  cursor: id.optional(),
  take: z.number().int().min(1).max(100).default(20),
});

const EDITABLE_FIELDS = [
  "question", "outcome", "rationale", "alternatives", "followUp", "attachmentIds",
  "type", "templateFields", "optionsMatrix", "confidence", "reversibility", "ownerId", "revisitAt", "outcomeReviewAt",
  "teamId", "reasons", "premiseAnswers",
] as const;

export const editDecisionInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  question: text(240).optional(),
  outcome: text(5000).nullable().optional(),
  rationale: text(5000).nullable().optional(),
  alternatives: text(5000).nullable().optional(),
  followUp: text(2000).nullable().optional(),
  // The proposal's full list of files in order, when it changes.
  attachmentIds: attachmentIdsSchema.optional(),
  // Signature depth (H2). A changed type keeps the text of keys both types
  // share; the server clears columns the new type has no place for.
  type: decisionTypeSchema.optional(),
  // The type's full set of template fields; null clears them.
  templateFields: templateFieldsSchema.nullable().optional(),
  optionsMatrix: optionsMatrixSchema.nullable().optional(),
  confidence: decisionConfidenceSchema.nullable().optional(),
  reversibility: decisionReversibilitySchema.nullable().optional(),
  ownerId: id.optional(),
  revisitAt: dateOnlySchema.nullable().optional(),
  outcomeReviewAt: dateOnlySchema.nullable().optional(),
  // Enterprise (H7 FR-12): the owning team; null clears it.
  teamId: id.nullable().optional(),
  // Public Premises: the full list of reasons in order; ones left out are removed.
  reasons: z.array(editDecisionReasonSchema).max(DECISION_ASSUMPTIONS_MAX).refine(linksEachPremiseOnce, PREMISE_ONCE).optional(),
  premiseAnswers: premiseAnswersSchema.optional(),
}).refine((value) => EDITABLE_FIELDS.some((field) => value[field] !== undefined), {
  message: "Provide at least one field to edit.",
}).superRefine((value, ctx) => {
  // Key checks need the type; without it the server checks against the stored type.
  if (value.type) refineTemplate(value, ctx, { requireKey: value.templateFields !== undefined });
});

export const finalizeDecisionInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  // "Finalize anyway" when the review rule is not met (decision reviews, FR-9).
  overrideReason: z.string().trim().min(10).max(2000).optional(),
  // The outcome review date (FR-26): omitted keeps the one chosen while
  // proposed, or sets 90 days from today; null turns it off.
  outcomeReviewAt: dateOnlySchema.nullable().optional(),
  // Intelligence (H6 FR-39): the choice made in the check dialog.
  check: decisionCheckChoiceSchema.optional(),
});

// Details stewards change at any time before supersession (FR-19 to FR-22,
// FR-26), through the decisionDetails router. Each change is a revision.
export const assumptionInputSchema = z.object({
  // The id of an assumption being kept or edited; omitted for a new one.
  id: id.optional(),
  text: text(300),
  // Left out: a new one holds, an existing one keeps the state it has. There is
  // no default, so that a state sent for a linked reason can be told from one
  // left out (Public Premises FR-30): only a sent one is checked and refused.
  state: z.enum(ASSUMPTION_STATES).optional(),
  note: z.string().trim().max(500).nullable().optional(),
  // Public Premises (FR-29, FR-30): the linked premise's number; null unlinks,
  // omitted leaves the link as it is. A linked reason's state follows it.
  premise: premiseNumberSchema.nullable().optional(),
});

export const setAssumptionsInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  // The full list in order; assumptions left out are removed.
  assumptions: z.array(assumptionInputSchema).max(DECISION_ASSUMPTIONS_MAX)
    .refine((items) => {
      const ids = items.flatMap((item) => (item.id ? [item.id] : []));
      return new Set(ids).size === ids.length;
    }, { message: "Each assumption can be listed once." })
    .refine(linksEachPremiseOnce, PREMISE_ONCE),
  premiseAnswers: premiseAnswersSchema.optional(),
});

export const setOwnerInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  ownerId: id,
});

// Enterprise (H7 FR-12): the owning team, or none.
export const setTeamInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  teamId: id.nullable(),
});

export const setDatesInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  // null clears; omitted leaves it as it is.
  revisitAt: dateOnlySchema.nullable().optional(),
  outcomeReviewAt: dateOnlySchema.nullable().optional(),
}).refine((value) => value.revisitAt !== undefined || value.outcomeReviewAt !== undefined, { message: "Choose a date to change." });

export const setBadgesInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  confidence: decisionConfidenceSchema.nullable().optional(),
  reversibility: decisionReversibilitySchema.nullable().optional(),
}).refine((value) => value.confidence !== undefined || value.reversibility !== undefined, { message: "Choose a badge to change." });

export const deleteDecisionInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
});

export const decisionRevisionsInputSchema = decisionByIdInputSchema.extend({
  cursor: z.number().int().positive().optional(),
  take: z.number().int().min(1).max(100).default(20),
});

export const supersedeDecisionInputSchema = z.object({
  workspaceId: id,
  oldDecisionId: id,
  replacementDecisionId: id,
  expectedOldVersion: z.number().int().positive(),
  expectedReplacementVersion: z.number().int().positive(),
  reason: z.string().trim().min(10).max(2000),
});

export const replacementCandidatesInputSchema = z.object({
  workspaceId: id,
  oldDecisionId: id,
  cursor: id.optional(),
  take: z.number().int().min(1).max(30).default(20),
});

// Decision reviews (decision reviews PRD, FR-1 to FR-4).
export const MAX_DECISION_REVIEWERS = 10;
const reviewNote = z.string().trim().max(2000);
const reviewRule = z.object({
  rule: z.enum(["ALL", "AT_LEAST"]),
  requiredApprovals: z.number().int().min(1).max(MAX_DECISION_REVIEWERS).optional(),
}).refine((value) => value.rule === "ALL" || value.requiredApprovals !== undefined, {
  message: "Say how many approvals are needed.",
  path: ["requiredApprovals"],
});

export const requestDecisionReviewInputSchema = decisionByIdInputSchema.extend({
  reviewerIds: z.array(id).min(1).max(MAX_DECISION_REVIEWERS)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each reviewer can be asked once." }),
  rule: reviewRule.optional(),
});

export const setDecisionReviewRuleInputSchema = decisionByIdInputSchema.and(reviewRule);

export const withdrawDecisionReviewInputSchema = decisionByIdInputSchema.extend({
  reviewerId: id,
});

export const respondToDecisionReviewInputSchema = decisionByIdInputSchema.extend({
  expectedVersion: z.number().int().positive(),
  // DISAGREE_COMMIT (signature depth FRD, FR-9): counts as an approval and
  // says why in 10 to 2,000 characters, like a dissent note.
  response: z.enum(["APPROVED", "OBJECTED", "DISAGREE_COMMIT"]),
  note: reviewNote.optional(),
}).refine((value) => value.response !== "OBJECTED" || Boolean(value.note), {
  message: "Say why you object.",
  path: ["note"],
}).refine((value) => value.response !== "DISAGREE_COMMIT" || (value.note?.length ?? 0) >= 10, {
  message: "Say why you disagree in at least 10 characters.",
  path: ["note"],
});

export type CreateDecisionInput = z.infer<typeof createDecisionInputSchema>;
export type AssumptionInput = z.infer<typeof assumptionInputSchema>;
export type SetAssumptionsInput = z.infer<typeof setAssumptionsInputSchema>;
export type SetOwnerInput = z.infer<typeof setOwnerInputSchema>;
export type SetTeamInput = z.infer<typeof setTeamInputSchema>;
export type SetDatesInput = z.infer<typeof setDatesInputSchema>;
export type SetBadgesInput = z.infer<typeof setBadgesInputSchema>;
export type DecisionByIdInput = z.infer<typeof decisionByIdInputSchema>;
export type ListDecisionsInput = z.infer<typeof listDecisionsInputSchema>;
export type EditDecisionInput = z.infer<typeof editDecisionInputSchema>;
export type FinalizeDecisionInput = z.infer<typeof finalizeDecisionInputSchema>;
export type DeleteDecisionInput = z.infer<typeof deleteDecisionInputSchema>;
export type DecisionRevisionsInput = z.infer<typeof decisionRevisionsInputSchema>;
export type SupersedeDecisionInput = z.infer<typeof supersedeDecisionInputSchema>;
export type ReplacementCandidatesInput = z.infer<typeof replacementCandidatesInputSchema>;
export type RequestDecisionReviewInput = z.infer<typeof requestDecisionReviewInputSchema>;
export type SetDecisionReviewRuleInput = z.infer<typeof setDecisionReviewRuleInputSchema>;
export type WithdrawDecisionReviewInput = z.infer<typeof withdrawDecisionReviewInputSchema>;
export type RespondToDecisionReviewInput = z.infer<typeof respondToDecisionReviewInputSchema>;
