import { z } from "zod";

import { clientNonceSchema } from "./message";

const id = z.string().cuid();

// Slash commands (real time FRD, FR-48 to FR-55). Commands are parsed in the
// browser (lib/slash) and call the routers that exist for each action; only
// /decide has its own procedure.
export const SLASH_COMMANDS = [
  "decide", "poll", "remind", "shrug", "me", "topic", "invite", "leave", "mute", "status", "away", "dnd", "help",
] as const;
export type SlashCommandName = (typeof SLASH_COMMANDS)[number];

// Where a composer is: commands are offered per place (FR-48, FR-53).
export const SLASH_PLACES = ["channel", "direct", "discussion"] as const;
export type SlashPlace = (typeof SLASH_PLACES)[number];

export const SHRUG = "¯\\_(ツ)_/¯";

// /decide <question> (FR-49): in a conversation it posts a decision card and
// creates the proposal linked to it; in a discussion it only creates the proposal.
export const slashDecideInputSchema = z.object({
  workspaceId: id,
  conversationId: id.optional(),
  discussionId: id.optional(),
  question: z.string().trim().min(1, "Write the question.").max(240),
  clientNonce: clientNonceSchema,
}).refine((value) => Boolean(value.conversationId) !== Boolean(value.discussionId), { message: "Run /decide in a conversation or a discussion.", path: ["conversationId"] });

export type SlashDecideResult = {
  decisionId: string;
  // The decision card message, in a conversation.
  messageId: string | null;
};

export type SlashDecideInput = z.infer<typeof slashDecideInputSchema>;
