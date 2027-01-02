import type { CreateDecisionInput } from "@repo/validators/decision";
import type { ConversationKind, WorkspaceRole } from "../../app/generated/prisma/client";

import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { conversationSourceTitle } from "../../lib/realtime/labels";
import { AppError } from "../errors/app-error";
import { canReadPage, requirePage } from "../pages/page.access";
import { canReadConversation, isPrivateConversation, requireConversation } from "./conversation.access";
import type { Tx } from "./decision-record";

// Where a new decision comes from (H2 FR-1; real time TDD, APIs; FRD FR-26,
// FR-39, FR-49; knowledge FRD FR-30, FR-66): a discussion (optionally one of
// its comments), a message, a poll, or a page. Exactly one, checked by the
// validator and again here. A decision is readable by the whole workspace, so
// a private source contributes only a generic title ("A direct message", "A
// private channel", "A private page"), never its name.

export type DecisionSourceConversation = { id: string; workspaceId: string; kind: ConversationKind; name: string | null };

export type ResolvedDecisionSource = {
  sourceWorkspaceId: string | null;
  sourceDiscussionId: string | null;
  sourceDiscussionTitle: string;
  sourceConversationId: string | null;
  comment: { id: string; body: string } | null;
  message: { id: string; body: string } | null;
  poll: { id: string; question: string; closedAt: Date | null; discussionId: string | null } | null;
  // The conversation a message or a poll lives in.
  conversation: DecisionSourceConversation | null;
  // A page (H4): any reader may propose from it (FR-30).
  page: { id: string; workspaceId: string; blockId: string; title: string; access: "WORKSPACE" | "LOCKED" | "PRIVATE"; createdById: string | null } | null;
  // The quote kept when the source changes or goes (H2 FR-3, H3 FR-19).
  quote: string | null;
};

const MESSAGE_NOT_FOUND = "Message not found.";
const POLL_NOT_FOUND = "Poll not found.";

async function readableConversation(tx: Tx, userId: string, workspaceId: string, conversationId: string, notFound: string): Promise<DecisionSourceConversation> {
  try {
    const conversation = await requireConversation(tx, userId, conversationId, "read", { workspaceId });
    return { id: conversation.id, workspaceId: conversation.workspaceId, kind: conversation.kind, name: conversation.name };
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", notFound);
    throw error;
  }
}

export async function resolveDecisionSource(tx: Tx, userId: string, role: WorkspaceRole, input: CreateDecisionInput): Promise<ResolvedDecisionSource> {
  const none = { sourceConversationId: null, comment: null, message: null, poll: null, conversation: null, page: null, quote: null };

  if (input.sourcePageId) {
    let page;
    try {
      page = await requirePage(tx, userId, input.sourcePageId, "read", { workspaceId: input.workspaceId });
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", "Page not found.");
      throw error;
    }
    if (page.isTemplate) throw new AppError("BAD_REQUEST", "Propose from a page, not a template.");
    const isPrivate = page.access === "PRIVATE";
    return {
      ...none,
      sourceWorkspaceId: null,
      sourceDiscussionId: null,
      // The decision is visible to the workspace: a private page lends no title (NFR-2).
      sourceDiscussionTitle: isPrivate ? "A private page" : pageTitleOrUntitled(page.title),
      page: { id: page.id, workspaceId: page.workspaceId, blockId: input.sourcePageBlockId!, title: page.title, access: page.access, createdById: page.createdById },
      quote: input.sourceQuote ?? null,
    };
  }

  if (input.sourceMessageId) {
    const message = await tx.message.findFirst({
      where: { id: input.sourceMessageId, workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true, body: true, conversationId: true },
    });
    if (!message) throw new AppError("NOT_FOUND", MESSAGE_NOT_FOUND);
    const conversation = await readableConversation(tx, userId, input.workspaceId, message.conversationId, MESSAGE_NOT_FOUND);
    return {
      ...none,
      sourceWorkspaceId: null,
      sourceDiscussionId: null,
      sourceDiscussionTitle: conversationSourceTitle(conversation.kind, conversation.name),
      sourceConversationId: conversation.id,
      message: { id: message.id, body: message.body },
      conversation,
      // Without a selection the quote is the message's text (FR-26).
      quote: (input.sourceQuote ?? message.body.trim().slice(0, 1000)) || null,
    };
  }

  if (input.sourcePollId) {
    const poll = await tx.poll.findFirst({
      where: { id: input.sourcePollId, workspaceId: input.workspaceId },
      select: { id: true, question: true, closedAt: true, conversationId: true, discussionId: true, createdById: true, convertedTo: { select: { id: true } } },
    });
    if (!poll) throw new AppError("NOT_FOUND", POLL_NOT_FOUND);
    // Readable first, so a hidden poll answers NOT_FOUND before any other refusal.
    const conversation = poll.conversationId ? await readableConversation(tx, userId, input.workspaceId, poll.conversationId, POLL_NOT_FOUND) : null;
    const discussion = !conversation && poll.discussionId
      ? await tx.discussion.findFirst({ where: { id: poll.discussionId, workspaceId: input.workspaceId }, select: { id: true, title: true } })
      : null;
    if (!conversation && !discussion) throw new AppError("NOT_FOUND", POLL_NOT_FOUND);
    // The creator or a manager converts (FR-39), once.
    if (poll.createdById !== userId && role !== "OWNER" && role !== "ADMIN") throw new AppError("FORBIDDEN", "Only the poll's creator or a workspace manager can convert it.");
    if (poll.convertedTo) throw new AppError("CONFLICT", "This poll was already converted to a decision.");
    return {
      ...none,
      sourceWorkspaceId: discussion ? input.workspaceId : null,
      sourceDiscussionId: discussion?.id ?? null,
      sourceDiscussionTitle: discussion ? discussion.title : conversationSourceTitle(conversation!.kind, conversation!.name),
      sourceConversationId: conversation?.id ?? null,
      poll: { id: poll.id, question: poll.question, closedAt: poll.closedAt, discussionId: discussion?.id ?? null },
      conversation,
    };
  }

  const [discussion, comment] = await Promise.all([
    tx.discussion.findFirst({ where: { id: input.sourceDiscussionId, workspaceId: input.workspaceId }, select: { id: true, title: true } }),
    // Promoting a comment (H2 FR-1): it must belong to the source discussion.
    input.sourceCommentId
      ? tx.comment.findFirst({ where: { id: input.sourceCommentId, workspaceId: input.workspaceId, discussionId: input.sourceDiscussionId }, select: { id: true, body: true } })
      : null,
  ]);
  if (!input.sourceDiscussionId || !discussion) throw new AppError("NOT_FOUND", "Discussion not found.");
  if (input.sourceCommentId && !comment) throw new AppError("NOT_FOUND", "Comment not found.");
  return {
    ...none,
    sourceWorkspaceId: input.workspaceId,
    sourceDiscussionId: discussion.id,
    sourceDiscussionTitle: discussion.title,
    comment,
    // The quote survives edits and deletion of the comment (H2 FR-3).
    quote: comment ? (input.sourceQuote ?? comment.body.trim().slice(0, 1000)) || null : null,
  };
}

// Whether a poll's events may go to the workspace (FR-64): discussion polls
// and polls in public channels.
export function isPublicPollSource(source: Pick<ResolvedDecisionSource, "conversation" | "poll">): boolean {
  return Boolean(source.poll) && (!source.conversation || !isPrivateConversation(source.conversation.kind));
}

// What the decision record shows about a page it was proposed from (FR-30):
// the link only for people who can read the page; otherwise "From a private
// page" (or nothing once the page was purged).
export async function pageSourceFor(
  db: Tx | Parameters<typeof canReadPage>[0],
  userId: string,
  record: { sourcePageId: string | null; sourcePageBlockId: string | null; sourceDiscussionTitle: string; sourceQuote: string | null },
) {
  if (!record.sourcePageId) return null;
  const visible = await canReadPage(db, userId, record.sourcePageId, { guests: true });
  return {
    visible,
    pageId: visible ? record.sourcePageId : null,
    blockId: visible ? record.sourcePageBlockId : null,
    title: visible ? record.sourceDiscussionTitle : "A private page",
    quote: record.sourceQuote,
  };
}

// What the decision record shows about a message or poll in a conversation
// (FR-26, FR-39): the link
// only for people who can read the conversation; otherwise "From a private
// conversation".
export async function conversationSourceFor(
  db: Tx | Parameters<typeof canReadConversation>[0],
  userId: string,
  record: { sourceConversationId: string | null; sourceMessageId: string | null; sourceDiscussionTitle: string; sourceQuote: string | null },
) {
  if (!record.sourceConversationId) return null;
  const visible = await canReadConversation(db, userId, record.sourceConversationId, { guests: true });
  return {
    visible,
    conversationId: visible ? record.sourceConversationId : null,
    messageId: visible ? record.sourceMessageId : null,
    title: visible ? record.sourceDiscussionTitle : "A private conversation",
    quote: record.sourceQuote,
  };
}
