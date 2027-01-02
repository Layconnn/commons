import { z } from "zod";

const id = z.string().cuid();
const blockId = z.string().min(1).max(64);

// Meeting notes to decisions (knowledge FRD, FR-64 to FR-69): decision lines,
// action items and follow-ups for decisions.
export const MEETING_PROPOSE_MAX = 30;

export const meetingItemsInputSchema = z.object({ pageId: id });

// One line or all lines (FR-66); the key makes pressing twice create each once.
export const meetingProposeInputSchema = z.object({
  pageId: id,
  blockIds: z.array(blockId).min(1).max(MEETING_PROPOSE_MAX).refine((ids) => new Set(ids).size === ids.length, { message: "Each line can be proposed once." }),
  reviewerIds: z.array(id).max(10).default([]),
  idempotencyKey: z.string().trim().min(8).max(128),
});

// "Follow-up for" (FR-68): stored on the to-do in the page content; null clears it.
export const meetingSetFollowUpInputSchema = z.object({
  pageId: id,
  blockId,
  decisionId: id.nullable(),
});

export const myActionItemsInputSchema = z.object({
  workspaceId: id.optional(),
  includeDone: z.boolean().default(false),
});

// Done from "Needs you" or My action items ticks the to-do in the page (FR-69).
export const setActionItemDoneInputSchema = z.object({
  taskId: id,
  done: z.boolean(),
});

export const decisionFollowUpsInputSchema = z.object({ workspaceId: id, decisionId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type ActionItem = {
  id: string;
  pageId: string;
  pageTitle: string;
  workspaceId: string;
  blockId: string;
  text: string;
  // null: "No owner" (FR-67); a member who left shows "Former owner" (FR-73).
  assignee: { id: string; label: string; member: boolean } | null;
  dueOn: Date | null;
  checked: boolean;
  checkedAt: Date | null;
  decision: { id: string; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" } | null;
  can: { tick: boolean };
  // Work (H5 FR-26): the task it was converted to, shown as its key chip;
  // and whether its page is private, so converting warns first.
  task?: { id: string; key: string } | null;
  privatePage?: boolean;
};

export type DecisionLine = {
  blockId: string;
  // The line without its prefix, up to 240 characters (FR-66).
  question: string;
  source: "block" | "prefix";
  // An embed follows it already (FR-65).
  proposedDecisionId: string | null;
};

export type MeetingItems = {
  decisionLines: DecisionLine[];
  actionItems: ActionItem[];
  // Members mentioned in the Attendees paragraph.
  attendees: { id: string; label: string }[];
  // Decisions sourced from or embedded in the page, for "Follow-up for".
  decisions: { id: string; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" }[];
};

export type MeetingProposeResult = { created: { blockId: string; decisionId: string }[]; skipped: string[] };

export type MeetingProposeInput = z.infer<typeof meetingProposeInputSchema>;
export type MyActionItemsInput = z.infer<typeof myActionItemsInputSchema>;
