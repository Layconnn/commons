import { z } from "zod";

const id = z.string().cuid();

// Block comments (knowledge FRD, FR-34 to FR-38): threads anchored to a range
// or a block with Yjs relative positions and a quote; never document edits.
export const PAGE_COMMENT_MAX = 4000;
export const PAGE_COMMENT_QUOTE_MAX = 300;
const body = z.string().trim().min(1, "Write a comment.").max(PAGE_COMMENT_MAX, `Keep comments under ${PAGE_COMMENT_MAX.toLocaleString("en")} characters.`);
// A base64 Yjs RelativePosition.
const anchor = z.string().min(1).max(512).regex(/^[A-Za-z0-9+/]*={0,2}$/);

export const listPageCommentsInputSchema = z.object({
  pageId: id,
  status: z.enum(["open", "resolved"]).default("open"),
});

export const pageCommentCountsInputSchema = z.object({ pageId: id });

export const createPageCommentInputSchema = z.object({
  pageId: id,
  blockId: z.string().min(1).max(64).nullable(),
  quote: z.string().max(PAGE_COMMENT_QUOTE_MAX),
  anchorStart: anchor.nullable(),
  anchorEnd: anchor.nullable(),
  body,
});

export const replyPageCommentInputSchema = z.object({ threadId: id, body });
export const editPageCommentInputSchema = z.object({ commentId: id, body });
export const pageCommentRefInputSchema = z.object({ commentId: id });
export const pageThreadRefInputSchema = z.object({ threadId: id });

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type PageCommentView = {
  id: string;
  author: { id: string | null; label: string };
  // "" once deleted ("This comment was deleted.").
  body: string;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  can: { edit: boolean; delete: boolean };
};

export type CommentThreadView = {
  id: string;
  pageId: string;
  blockId: string | null;
  quote: string;
  anchorStart: string | null;
  anchorEnd: string | null;
  resolvedAt: Date | null;
  resolvedByLabel: string | null;
  createdBy: { id: string | null; label: string };
  createdAt: Date;
  comments: PageCommentView[];
  can: { reply: boolean; resolve: boolean };
};

export type PageCommentCounts = { open: number; resolved: number };

export type CreatePageCommentInput = z.infer<typeof createPageCommentInputSchema>;
export type ListPageCommentsInput = z.infer<typeof listPageCommentsInputSchema>;
