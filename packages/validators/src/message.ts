import { z } from "zod";

import { GROUP_OTHERS_MAX, type ConversationKind } from "./conversation";
import { REACTION_EMOJI } from "./discussion";
import { attachmentIdsSchema } from "./files";

const id = z.string().cuid();

// Messages (real time FRD, FR-16 to FR-27).
export const MESSAGE_KINDS = ["USER", "ME", "SYSTEM", "POLL", "DECISION"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_MAX = 4000;
// Newest 50 first, 50 more per scroll up (FR-17); since() returns up to 100.
export const MESSAGE_PAGE = 50;
export const MESSAGE_SINCE_MAX = 100;
// A quote reply shows the first 200 characters (FR-22).
export const QUOTE_PREVIEW_MAX = 200;
// Move to a discussion: the message and up to 20 following ones (FR-27).
export const MOVE_FOLLOWING_MAX = 20;
// Promote a selection of 1 to 1,000 characters (FR-26).
export const PROMOTE_SELECTION_MAX = 1000;

// System lines (FRD, States and copy) render from metadata, so names stay current.
export const SYSTEM_ACTIONS = [
  "joined", "left", "added", "removed", "topic", "renamed", "archived", "unarchived", "description",
  "discussion_started", "decision_proposed",
  // Work (H5 FR-65): a rule's "post in a channel" action, as "Commons automation".
  "automation_post",
] as const;
export type SystemAction = (typeof SYSTEM_ACTIONS)[number];

export type SystemMetadata = {
  action: SystemAction;
  userIds?: string[];
  name?: string;
  topic?: string;
  discussionId?: string;
  decisionId?: string;
  title?: string;
  // automation_post (H5): the rule's name and the posted text, placeholders filled.
  ruleName?: string;
  text?: string;
};

// A send retried after a network error is stored once (FR-16, NFR-12).
export const clientNonceSchema = z.string().trim().min(8).max(64);

const body = z.string().max(MESSAGE_MAX, `Keep messages under ${MESSAGE_MAX.toLocaleString("en-US")} characters.`);

// Text, files, or both: an empty message is refused (FR-16, FR-21).
function hasContent(value: { body: string; attachmentIds?: string[] }) {
  return value.body.trim().length > 0 || (value.attachmentIds?.length ?? 0) > 0;
}

// Opaque keyset cursor over (createdAt, id).
const cursor = z.string().min(1).max(100);

export const listMessagesInputSchema = z.object({
  workspaceId: id,
  conversationId: id,
  // Older than this cursor; omitted for the newest page.
  cursor: cursor.optional(),
  take: z.number().int().min(1).max(MESSAGE_PAGE).default(MESSAGE_PAGE),
});

// Messages after the newest one the view has, for appending on message.created.
export const messagesSinceInputSchema = z.object({
  workspaceId: id,
  conversationId: id,
  afterId: id,
});

export const messageRefInputSchema = z.object({
  workspaceId: id,
  messageId: id,
});

export const sendMessageInputSchema = z.object({
  workspaceId: id,
  conversationId: id,
  body,
  kind: z.enum(["USER", "ME"]).default("USER"),
  replyToId: id.optional(),
  attachmentIds: attachmentIdsSchema.optional(),
  clientNonce: clientNonceSchema,
}).refine(hasContent, { message: "Write a message or add a file.", path: ["body"] });

export const editMessageInputSchema = z.object({
  workspaceId: id,
  messageId: id,
  body: body.refine((value) => value.trim().length > 0, "Write a message."),
});

export const reactToMessageInputSchema = z.object({
  workspaceId: id,
  messageId: id,
  emoji: z.enum(REACTION_EMOJI),
});

export const moveToDiscussionInputSchema = z.object({
  workspaceId: id,
  messageId: id,
  title: z.string().trim().min(3).max(120),
  // Following messages from the same conversation to quote as well.
  followingIds: z.array(id).max(MOVE_FOLLOWING_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each message can be chosen once." })
    .default([]),
});

// direct.sendFirst: creates the conversation with its first message (FR-11).
export const sendFirstDirectInputSchema = z.object({
  workspaceId: id,
  userIds: z.array(id).max(GROUP_OTHERS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Each person can be added once." }),
  body,
  attachmentIds: attachmentIdsSchema.optional(),
  clientNonce: clientNonceSchema,
}).refine(hasContent, { message: "Write a message or add a file.", path: ["body"] });

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

export type MessageAuthor = {
  id: string | null;
  label: string;
  username: string | null;
  avatarKey: string | null;
};

export type MessageReaction = {
  emoji: (typeof REACTION_EMOJI)[number];
  count: number;
  mine: boolean;
  // Names for the tooltip and accessible name (FR-20).
  people: string[];
};

export type MessageAttachment = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
};

export type MessageItem = {
  id: string;
  conversationId: string;
  workspaceId: string;
  kind: MessageKind;
  author: MessageAuthor;
  // "" once deleted.
  body: string;
  metadata: SystemMetadata | { decisionId: string } | null;
  replyTo: { id: string; authorLabel: string; preview: string; deleted: boolean } | null;
  reactions: MessageReaction[];
  attachments: MessageAttachment[];
  pollId: string | null;
  promotedDecision: { id: string; question: string } | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  clientNonce: string | null;
};

export type MessagePage = {
  items: MessageItem[];
  // For the next older page; null at the start of the conversation.
  nextCursor: string | null;
};

export type MessageRevisionItem = {
  id: string;
  body: string;
  editorLabel: string;
  createdAt: Date;
};

// Where a message lives, for labels in search, notifications and quotes.
export type MessagePlace = { conversationId: string; kind: ConversationKind; label: string };

export type ListMessagesInput = z.infer<typeof listMessagesInputSchema>;
export type MessagesSinceInput = z.infer<typeof messagesSinceInputSchema>;
export type MessageRefInput = z.infer<typeof messageRefInputSchema>;
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;
export type EditMessageInput = z.infer<typeof editMessageInputSchema>;
export type ReactToMessageInput = z.infer<typeof reactToMessageInputSchema>;
export type MoveToDiscussionInput = z.infer<typeof moveToDiscussionInputSchema>;
export type SendFirstDirectInput = z.infer<typeof sendFirstDirectInputSchema>;
