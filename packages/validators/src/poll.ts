import { z } from "zod";

const id = z.string().cuid();

// Polls (real time FRD, FR-35 to FR-40), in a conversation or as a discussion reply.
export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 120;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 10;
// A closing time 5 minutes to 30 days ahead (FR-35); checked on the server.
export const POLL_CLOSES_MIN_MS = 5 * 60 * 1000;
export const POLL_CLOSES_MAX_MS = 30 * 24 * 60 * 60 * 1000;

const option = z.string().trim().min(1, "Write the option.").max(POLL_OPTION_MAX, `Keep options under ${POLL_OPTION_MAX} characters.`);

export const createPollInputSchema = z.object({
  workspaceId: id,
  // Exactly one place: a conversation, or a discussion (as a reply, optionally to a reply).
  conversationId: id.optional(),
  discussionId: id.optional(),
  parentCommentId: id.optional(),
  question: z.string().trim().min(1, "Write the question.").max(POLL_QUESTION_MAX),
  options: z.array(option).min(POLL_OPTIONS_MIN, "Add at least two options.").max(POLL_OPTIONS_MAX, "Up to ten options.")
    .refine((options) => new Set(options.map((value) => value.toLowerCase())).size === options.length, { message: "Each option must be different." }),
  multiple: z.boolean().default(false),
  anonymous: z.boolean().default(false),
  closesAt: z.coerce.date().optional(),
  clientNonce: z.string().trim().min(8).max(64),
}).refine((value) => Boolean(value.conversationId) !== Boolean(value.discussionId), { message: "Post the poll in a conversation or a discussion.", path: ["conversationId"] })
  .refine((value) => !value.parentCommentId || Boolean(value.discussionId), { message: "A reply needs its discussion.", path: ["parentCommentId"] });

export const pollRefInputSchema = z.object({
  workspaceId: id,
  pollId: id,
});

// The full set of the voter's choices; an empty list removes their vote (FR-36).
export const votePollInputSchema = z.object({
  workspaceId: id,
  pollId: id,
  optionIds: z.array(id).max(POLL_OPTIONS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each option can be chosen once." }),
});

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

export type PollOptionView = {
  id: string;
  position: number;
  label: string;
  votes: number;
  // Whole percent of voters (text beside the bar, FR-37).
  percent: number;
  mine: boolean;
  // Empty for anonymous polls, for everyone (FR-37).
  voters: { id: string; label: string }[];
};

export type PollView = {
  id: string;
  workspaceId: string;
  conversationId: string | null;
  messageId: string | null;
  discussionId: string | null;
  commentId: string | null;
  question: string;
  multiple: boolean;
  anonymous: boolean;
  closesAt: Date | null;
  closedAt: Date | null;
  closedByLabel: string | null;
  createdById: string | null;
  createdByLabel: string;
  voterCount: number;
  options: PollOptionView[];
  convertedTo: { id: string; question: string } | null;
  can: { vote: boolean; close: boolean; convert: boolean };
};

// Prefill for the decision form (FR-39): outcome is the leading option or
// "Tied: A and B"; alternatives list every other option with its votes.
export type PollConvertDraft = {
  pollId: string;
  question: string;
  outcome: string;
  alternatives: string;
};

export type CreatePollInput = z.infer<typeof createPollInputSchema>;
export type PollRefInput = z.infer<typeof pollRefInputSchema>;
export type VotePollInput = z.infer<typeof votePollInputSchema>;
