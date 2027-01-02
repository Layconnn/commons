import type {
  CommentThreadView,
  CreatePageCommentInput,
  ListPageCommentsInput,
  PageCommentCounts,
  PageCommentView,
} from "@repo/validators/page-comment";
import { PAGE_COMMENT_QUOTE_MAX } from "@repo/validators/page-comment";

import { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { PAGE_IN_TRASH, requirePage, type AccessiblePage } from "../pages/page.access";
import { emitPage, type PageAudience } from "../pages/page-live";
import { activityActorLabel } from "./activity.service";
import { notificationService } from "./notification.service";

// Block comments (knowledge TDD, APIs and "Why comments are anchored, not
// marks"; FRD F9, FR-34 to FR-38, Permissions). A thread is anchored to a
// range (two Yjs relative positions plus its quote) or to a block, and never
// edits the document, so readers of a Locked page comment too. Every call
// goes through requirePage: comment to write, read to list. Resolving and
// reopening belong to the thread's creator and the page's editors; a comment
// is edited by its author and deleted by its author or a workspace manager.
// A thread whose comments are all deleted disappears.
//
// Live: every change emits page.comments for the page (g), scoped by its
// access through emitPage, so a private page's threads never reach ws:
// (FR-72, NFR-2). New comments plan PAGE_COMMENT and PAGE_MENTION through
// the notification queue (page-notifications/comments.ts). Comments are not
// activity events: FR-70 lists the page events that are, and a page's
// comment stream would flood the feed.

type RequestContext = { requestId: string };

export const THREAD_NOT_FOUND = "This thread no longer exists.";
export const COMMENT_NOT_FOUND = "This comment no longer exists.";
const NOT_AUTHOR = "You can only change your own comments.";
const CANNOT_DELETE = "You can only delete your own comments.";
const CANNOT_RESOLVE = "Only the thread's creator or the page's editors can resolve it.";
const COMMENT_DELETED = "This comment was deleted.";
// A page holds at most this many threads in each list (open, resolved).
const LIST_LIMIT = 500;

const commentSelect = {
  id: true, authorId: true, authorLabel: true, body: true, editedAt: true, deletedAt: true, createdAt: true,
  author: { select: { name: true, username: true } },
} satisfies Prisma.PageCommentSelect;

const threadSelect = {
  id: true, workspaceId: true, pageId: true, blockId: true, quote: true, anchorStart: true, anchorEnd: true,
  resolvedAt: true, resolvedByLabel: true, createdById: true, createdByLabel: true, createdAt: true,
  comments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: commentSelect },
} satisfies Prisma.PageCommentThreadSelect;

type ThreadRow = Prisma.PageCommentThreadGetPayload<{ select: typeof threadSelect }>;
type CommentRow = Prisma.PageCommentGetPayload<{ select: typeof commentSelect }>;

const isManager = (page: AccessiblePage) => page.role === "OWNER" || page.role === "ADMIN";

// The thread's creator and the page's editors resolve and reopen (FR-36).
const canResolve = (userId: string, page: AccessiblePage, thread: { createdById: string | null }) =>
  page.viewer.canComment && !page.archivedAt && (thread.createdById === userId || page.viewer.canEdit);

function commentView(userId: string, page: AccessiblePage, comment: CommentRow): PageCommentView {
  const deleted = Boolean(comment.deletedAt);
  const own = comment.authorId === userId;
  const writable = page.viewer.canComment && !page.archivedAt && !deleted;
  return {
    id: comment.id,
    author: { id: comment.authorId, label: comment.author ? activityActorLabel(comment.author) : comment.authorLabel },
    body: deleted ? "" : comment.body,
    editedAt: comment.editedAt,
    deletedAt: comment.deletedAt,
    createdAt: comment.createdAt,
    can: { edit: writable && own, delete: writable && (own || isManager(page)) },
  };
}

function threadView(userId: string, page: AccessiblePage, thread: ThreadRow): CommentThreadView {
  return {
    id: thread.id,
    pageId: thread.pageId,
    blockId: thread.blockId,
    quote: thread.quote,
    anchorStart: thread.anchorStart,
    anchorEnd: thread.anchorEnd,
    resolvedAt: thread.resolvedAt,
    resolvedByLabel: thread.resolvedByLabel,
    createdBy: { id: thread.createdById, label: thread.createdByLabel },
    createdAt: thread.createdAt,
    comments: thread.comments.map((comment) => commentView(userId, page, comment)),
    can: { reply: page.viewer.canComment && !page.archivedAt, resolve: canResolve(userId, page, thread) },
  };
}

// Who hears about the page: a row answers to its database (page-live.ts).
async function audienceOf(page: AccessiblePage): Promise<PageAudience> {
  if (!page.databaseId) return { id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: page.createdById };
  const database = await prisma.page.findUnique({ where: { id: page.databaseId }, select: { createdById: true } });
  return { id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: database?.createdById ?? page.createdById };
}

async function announce(page: AccessiblePage, userId: string) {
  emitPage(await audienceOf(page), "page.comments", { by: userId });
}

async function actorLabel(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  if (!user) throw new AppError("UNAUTHORIZED", "Sign in again to continue.");
  return activityActorLabel(user);
}

// Writing needs comment access and a page outside the trash.
async function requireCommenting(userId: string, pageId: string): Promise<AccessiblePage> {
  const page = await requirePage(prisma, userId, pageId, "comment", { guests: true });
  if (page.archivedAt) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
  return page;
}

// A thread the caller can see (NOT_FOUND for a page they cannot read).
async function threadFor(userId: string, threadId: string, mode: "read" | "comment") {
  const thread = await prisma.pageCommentThread.findUnique({ where: { id: threadId }, select: { id: true, pageId: true, createdById: true, resolvedAt: true } });
  if (!thread) throw new AppError("NOT_FOUND", THREAD_NOT_FOUND);
  const page = mode === "comment" ? await requireCommenting(userId, thread.pageId) : await requirePage(prisma, userId, thread.pageId, "read", { guests: true });
  return { thread, page };
}

async function loadThread(userId: string, page: AccessiblePage, threadId: string): Promise<CommentThreadView> {
  const row = await prisma.pageCommentThread.findUnique({ where: { id: threadId }, select: threadSelect });
  if (!row) throw new AppError("NOT_FOUND", THREAD_NOT_FOUND);
  return threadView(userId, page, row);
}

// Replying shows the thread was read: its comment notifications for the
// caller are done (PAGE_COMMENT is one per thread until read, FR-38).
async function markThreadRead(userId: string, pageId: string, threadId: string) {
  const result = await prisma.notification.updateMany({
    where: {
      recipientUserId: userId,
      pageId,
      readAt: null,
      type: { in: ["PAGE_COMMENT", "PAGE_MENTION"] },
      metadata: { path: ["threadId"], equals: threadId },
    },
    data: { readAt: new Date() },
  });
  if (result.count) emitLive({ k: "home.dismissed", u: userId, by: userId });
}

// A deleted comment leaves nothing to answer: its notifications are done, so
// the next comment in the thread notifies again.
async function settleNotificationsFor(pageId: string, commentId: string) {
  const where = { pageId, readAt: null, type: { in: ["PAGE_COMMENT", "PAGE_MENTION"] as ("PAGE_COMMENT" | "PAGE_MENTION")[] }, metadata: { path: ["commentId"], equals: commentId } };
  const recipients = await prisma.notification.findMany({ where, select: { recipientUserId: true } });
  if (!recipients.length) return;
  await prisma.notification.updateMany({ where, data: { readAt: new Date() } });
  for (const recipient of new Set(recipients.map((row) => row.recipientUserId))) emitLive({ k: "home.dismissed", u: recipient, by: recipient });
}

async function notify(page: AccessiblePage, userId: string, threadId: string, commentId: string, context: RequestContext) {
  // Only its creator reads a private page, and they wrote the comment.
  if (page.access === "PRIVATE") return;
  await notificationService.enqueuePageEvent({
    kind: "page_comment", requestId: context.requestId, actorUserId: userId, workspaceId: page.workspaceId, pageId: page.id, threadId, commentId,
  });
}

const quoteOf = (quote: string) => quote.trim().slice(0, PAGE_COMMENT_QUOTE_MAX).trim();

export const pageCommentService = {
  // Open or resolved threads of a page, oldest first; the panel puts open
  // threads in document order from their anchors (FR-34).
  async list(userId: string, input: ListPageCommentsInput): Promise<CommentThreadView[]> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const rows = await prisma.pageCommentThread.findMany({
      where: { pageId: page.id, resolvedAt: input.status === "resolved" ? { not: null } : null, comments: { some: { deletedAt: null } } },
      orderBy: input.status === "resolved" ? [{ resolvedAt: "desc" }, { id: "desc" }] : [{ createdAt: "asc" }, { id: "asc" }],
      take: LIST_LIMIT,
      select: threadSelect,
    });
    return rows.map((row) => threadView(userId, page, row));
  },

  async counts(userId: string, input: { pageId: string }): Promise<PageCommentCounts> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const [open, resolved] = await Promise.all([
      prisma.pageCommentThread.count({ where: { pageId: page.id, resolvedAt: null, comments: { some: { deletedAt: null } } } }),
      prisma.pageCommentThread.count({ where: { pageId: page.id, resolvedAt: { not: null }, comments: { some: { deletedAt: null } } } }),
    ]);
    return { open, resolved };
  },

  // A new thread on a selection (both relative positions) or a block (none).
  async create(userId: string, input: CreatePageCommentInput, context: RequestContext): Promise<CommentThreadView> {
    if (Boolean(input.anchorStart) !== Boolean(input.anchorEnd)) throw new AppError("BAD_REQUEST", "A comment's range needs both ends.");
    const quote = quoteOf(input.quote);
    if (!input.anchorStart && !input.blockId) throw new AppError("BAD_REQUEST", "Choose text or a block to comment on.");
    if (input.anchorStart && !quote) throw new AppError("BAD_REQUEST", "Select some text to comment on.");
    const page = await requireCommenting(userId, input.pageId);
    const label = await actorLabel(userId);
    const thread = await prisma.pageCommentThread.create({
      data: {
        workspaceId: page.workspaceId, pageId: page.id, blockId: input.blockId, quote,
        anchorStart: input.anchorStart, anchorEnd: input.anchorEnd, createdById: userId, createdByLabel: label,
        comments: { create: { workspaceId: page.workspaceId, authorId: userId, authorLabel: label, body: input.body } },
      },
      select: { id: true, comments: { select: { id: true } } },
    });
    await announce(page, userId);
    await notify(page, userId, thread.id, thread.comments[0]!.id, context);
    return loadThread(userId, page, thread.id);
  },

  // Readers reply to open and resolved threads alike (FR-35).
  async reply(userId: string, input: { threadId: string; body: string }, context: RequestContext): Promise<CommentThreadView> {
    const { thread, page } = await threadFor(userId, input.threadId, "comment");
    const label = await actorLabel(userId);
    const comment = await prisma.$transaction(async (tx) => {
      const created = await tx.pageComment.create({
        data: { threadId: thread.id, workspaceId: page.workspaceId, authorId: userId, authorLabel: label, body: input.body },
        select: { id: true },
      });
      await tx.pageCommentThread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } });
      return created;
    }).catch((error: unknown) => {
      // The thread was deleted between the check and the write.
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2025")) throw new AppError("NOT_FOUND", THREAD_NOT_FOUND);
      throw error;
    });
    await markThreadRead(userId, page.id, thread.id);
    await announce(page, userId);
    await notify(page, userId, thread.id, comment.id, context);
    return loadThread(userId, page, thread.id);
  },

  // Authors edit their own comments; the comment shows "(edited)" (FR-35).
  async edit(userId: string, input: { commentId: string; body: string }): Promise<CommentThreadView> {
    const comment = await prisma.pageComment.findUnique({ where: { id: input.commentId }, select: { id: true, authorId: true, deletedAt: true, body: true, thread: { select: { id: true, pageId: true } } } });
    if (!comment) throw new AppError("NOT_FOUND", COMMENT_NOT_FOUND);
    const page = await requireCommenting(userId, comment.thread.pageId);
    if (comment.deletedAt) throw new AppError("NOT_FOUND", COMMENT_DELETED);
    if (comment.authorId !== userId) throw new AppError("FORBIDDEN", NOT_AUTHOR);
    if (comment.body !== input.body) {
      await prisma.pageComment.update({ where: { id: comment.id }, data: { body: input.body, editedAt: new Date() } });
      await announce(page, userId);
    }
    return loadThread(userId, page, comment.thread.id);
  },

  // The author, or a manager on a page they can read (FRD Permissions). The
  // comment reads "This comment was deleted."; the last one takes the thread.
  async delete(userId: string, input: { commentId: string }): Promise<{ ok: true }> {
    const comment = await prisma.pageComment.findUnique({ where: { id: input.commentId }, select: { id: true, authorId: true, deletedAt: true, threadId: true, thread: { select: { pageId: true } } } });
    if (!comment) throw new AppError("NOT_FOUND", COMMENT_NOT_FOUND);
    const page = await requireCommenting(userId, comment.thread.pageId);
    if (comment.authorId !== userId && !isManager(page)) throw new AppError("FORBIDDEN", CANNOT_DELETE);
    if (comment.deletedAt) return { ok: true };
    await prisma.$transaction(async (tx) => {
      await tx.pageComment.update({ where: { id: comment.id }, data: { body: "", deletedAt: new Date() } });
      const left = await tx.pageComment.count({ where: { threadId: comment.threadId, deletedAt: null } });
      if (!left) await tx.pageCommentThread.delete({ where: { id: comment.threadId } });
    });
    await settleNotificationsFor(page.id, comment.id);
    await announce(page, userId);
    return { ok: true };
  },

  // Resolved threads lose their highlight and move to Resolved, showing who
  // resolved them (FR-36). Repeating it changes nothing.
  async resolve(userId: string, input: { threadId: string }): Promise<CommentThreadView> {
    const { thread, page } = await threadFor(userId, input.threadId, "comment");
    if (!canResolve(userId, page, thread)) throw new AppError("FORBIDDEN", CANNOT_RESOLVE);
    if (!thread.resolvedAt) {
      const label = await actorLabel(userId);
      await prisma.pageCommentThread.updateMany({ where: { id: thread.id, resolvedAt: null }, data: { resolvedAt: new Date(), resolvedById: userId, resolvedByLabel: label } });
      await announce(page, userId);
    }
    return loadThread(userId, page, thread.id);
  },

  async reopen(userId: string, input: { threadId: string }): Promise<CommentThreadView> {
    const { thread, page } = await threadFor(userId, input.threadId, "comment");
    if (!canResolve(userId, page, thread)) throw new AppError("FORBIDDEN", CANNOT_RESOLVE);
    if (thread.resolvedAt) {
      await prisma.pageCommentThread.updateMany({ where: { id: thread.id, resolvedAt: { not: null } }, data: { resolvedAt: null, resolvedById: null, resolvedByLabel: null } });
      await announce(page, userId);
    }
    return loadThread(userId, page, thread.id);
  },
};
