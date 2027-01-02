import type { JSONContent } from "@tiptap/core";

import type { AiTerms, DraftSource, SourceType } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { AI_COPY } from "../../lib/ai/labels";
import { SOURCE_CHARS } from "../../lib/ai/limits";
import { blockList } from "../../lib/pages/derive";
import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { eligibleConversationWhere, eligiblePageWhere, isEligibleSource, isReadableSource } from "../ai/eligible";
import { trimTo } from "../ai/prompt";
import { numberSources, sourceHref, type Source } from "../ai/sources";
import { AppError } from "../errors/app-error";

// Draft sources (H6 TDD, Draft a decision; FRD FR-32). What a draft reads:
// a discussion (its body and up to 200 replies, oldest first), a message (the
// message, its thread replies and up to 50 messages around it), a page (its
// blocks, up to 30,000 characters) or a selection (the selected blocks).
// The member must be able to read the item, and on free terms it must not be
// private (refused with the FR-30 message, never sent). Each reply, message
// or block is one citable source with its author and time.

type Db = Prisma.TransactionClient;
type Viewer = { userId: string; terms: AiTerms };
type Candidate = Omit<Source, "id">;

export const DRAFT_COMMENTS = 200;
export const DRAFT_AROUND = 50;
export const DRAFT_REPLIES = 100;
// One source's text at most; the pack at most SOURCE_CHARS.DRAFT (NFR-10).
export const DRAFT_ITEM_CHARS = 2_000;
export const DRAFT_BLOCKS = 200;
// A decision's quote from a page (H4 FR-30: 1 to 1,000 characters).
export const PAGE_QUOTE_MAX = 1_000;

// A page block the draft read, for the propose-from-page target (FR-34).
export type DraftBlock = { sourceId: string; blockId: string; text: string };

export type DraftPack = {
  sources: Source[];
  // Page and selection drafts: the blocks sent, in order.
  blocks: DraftBlock[];
  // Message drafts: the conversation the promote dialog opens in.
  conversationId: string | null;
};

export const NOT_AVAILABLE: Record<DraftSource["kind"], string> = {
  discussion: "This discussion isn't available.",
  message: "This message isn't available.",
  page: "This page isn't available.",
  selection: "This page isn't available.",
};

const label = (user: { name: string | null; username: string }) => user.name?.trim() || user.username;

// In order until the budget is spent (the oldest replies are kept first).
function fit(candidates: Candidate[], budget = SOURCE_CHARS.DRAFT): Candidate[] {
  const kept: Candidate[] = [];
  let used = 0;
  for (const candidate of candidates) {
    const cost = candidate.text.length + candidate.title.length + 80;
    if (used + cost > budget) break;
    kept.push(candidate);
    used += cost;
  }
  return kept;
}

// Readable, in this workspace's terms eligible, or refused: not found for
// people who cannot read it, the FR-30 message for private items on free terms.
export async function requireDraftSource(db: Db, viewer: Viewer, source: DraftSource): Promise<void> {
  const ref: { type: SourceType; refId: string } = source.kind === "discussion" ? { type: "discussion", refId: source.id }
    : source.kind === "message" ? { type: "message", refId: source.id }
      : { type: "page", refId: source.id };
  if (!(await isReadableSource(db, viewer.userId, ref))) throw new AppError("NOT_FOUND", NOT_AVAILABLE[source.kind]);
  if (!(await isEligibleSource(db, viewer.userId, ref, viewer.terms))) throw new AppError("FORBIDDEN", AI_COPY.freeTermsPrivate);
}

export async function discussionDraftSources(db: Db, workspaceId: string, discussionId: string): Promise<DraftPack> {
  const discussion = await db.discussion.findFirst({
    where: { id: discussionId, workspaceId },
    select: {
      id: true, title: true, body: true, createdAt: true, updatedAt: true, author: { select: { name: true, username: true } },
      comments: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: DRAFT_COMMENTS,
        select: { id: true, body: true, createdAt: true, updatedAt: true, author: { select: { name: true, username: true } } },
      },
    },
  });
  if (!discussion) throw new AppError("NOT_FOUND", NOT_AVAILABLE.discussion);
  const candidates: Candidate[] = [
    {
      type: "discussion", refId: discussion.id, workspaceId, title: discussion.title, place: "Discussion", author: label(discussion.author),
      date: discussion.createdAt, updatedAt: discussion.updatedAt, text: `${discussion.title}\n${trimTo(discussion.body, DRAFT_ITEM_CHARS)}`,
      href: sourceHref("discussion", { workspaceId, id: discussion.id }),
    },
    ...discussion.comments.filter((comment) => comment.body.trim()).map((comment): Candidate => ({
      type: "comment", refId: comment.id, workspaceId, title: discussion.title, place: `Reply in “${discussion.title}”`, author: label(comment.author),
      date: comment.createdAt, updatedAt: comment.updatedAt, text: trimTo(comment.body, DRAFT_ITEM_CHARS),
      href: sourceHref("comment", { workspaceId, id: comment.id, discussionId: discussion.id }),
    })),
  ];
  return { sources: numberSources(fit(candidates)), blocks: [], conversationId: null };
}

export async function messageDraftSources(db: Db, viewer: Viewer, workspaceId: string, messageId: string): Promise<DraftPack> {
  const visible = { deletedAt: null, kind: { not: "SYSTEM" as const } };
  const anchor = await db.message.findFirst({
    where: { id: messageId, workspaceId, ...visible, conversation: eligibleConversationWhere(viewer.userId, viewer.terms) },
    select: { id: true, conversationId: true, replyToId: true, createdAt: true, conversation: { select: { kind: true, name: true } } },
  });
  if (!anchor) throw new AppError("NOT_FOUND", NOT_AVAILABLE.message);
  const inConversation = { conversationId: anchor.conversationId, ...visible };
  const select = { id: true, body: true, authorLabel: true, createdAt: true, updatedAt: true } as const;
  const half = DRAFT_AROUND / 2;
  const [own, parent, replies, before, after] = await Promise.all([
    db.message.findUniqueOrThrow({ where: { id: anchor.id }, select }),
    anchor.replyToId ? db.message.findFirst({ where: { ...inConversation, id: anchor.replyToId }, select }) : null,
    db.message.findMany({ where: { ...inConversation, replyToId: anchor.id }, select, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: DRAFT_REPLIES }),
    db.message.findMany({ where: { ...inConversation, createdAt: { lt: anchor.createdAt } }, select, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: half }),
    db.message.findMany({ where: { ...inConversation, createdAt: { gt: anchor.createdAt } }, select, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: half }),
  ]);
  const { kind, name } = anchor.conversation;
  const place = kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? `#${name ?? "channel"}` : kind === "DIRECT" ? "Direct message" : "Group message";
  // The message and its thread first, then the nearest messages, within the
  // budget; shown to the model in time order.
  const around = [...before, ...after].sort((a, b) => Math.abs(a.createdAt.getTime() - anchor.createdAt.getTime()) - Math.abs(b.createdAt.getTime() - anchor.createdAt.getTime()));
  const seen = new Set<string>();
  const ordered = [own, ...(parent ? [parent] : []), ...replies, ...around].filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  const candidates = ordered.filter((row) => row.body.trim()).map((row): Candidate => ({
    type: "message", refId: row.id, workspaceId, title: place, place, author: row.authorLabel, date: row.createdAt, updatedAt: row.updatedAt,
    text: trimTo(row.body, DRAFT_ITEM_CHARS), href: sourceHref("message", { workspaceId, id: row.id, conversationId: anchor.conversationId }),
  }));
  const kept = fit(candidates).sort((a, b) => a.date.getTime() - b.date.getTime() || a.refId.localeCompare(b.refId));
  return { sources: numberSources(kept), blocks: [], conversationId: anchor.conversationId };
}

// A page's blocks with text, in document order: textblocks and image
// captions (a list item's text is its first paragraph, already a block).
export function pageBlocks(contentJson: unknown, plainText: string): { blockId: string | null; text: string }[] {
  if (contentJson && typeof contentJson === "object") {
    return blockList(contentJson as JSONContent)
      .filter((block) => block.type !== "listItem" && block.type !== "taskItem" && block.text.trim())
      .map((block) => ({ blockId: block.blockId, text: block.text.trim() }));
  }
  // Not derived yet: its text by line, without block ids.
  return plainText.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((text) => ({ blockId: null, text }));
}

export async function pageDraftSources(db: Db, viewer: Viewer, workspaceId: string, pageId: string, blockIds?: string[]): Promise<DraftPack> {
  const page = await db.page.findFirst({
    where: { id: pageId, workspaceId, ...eligiblePageWhere(viewer.userId, viewer.terms) },
    select: { id: true, title: true, contentJson: true, plainText: true, createdByLabel: true, lastEditedLabel: true, createdAt: true, lastEditedAt: true, updatedAt: true },
  });
  if (!page) throw new AppError("NOT_FOUND", NOT_AVAILABLE.page);
  let blocks = pageBlocks(page.contentJson, page.plainText);
  if (blockIds) {
    const wanted = new Set(blockIds);
    blocks = blocks.filter((block) => block.blockId && wanted.has(block.blockId));
    // The editor saves a moment after typing; the selection may not be in the saved text yet.
    if (!blocks.length) throw new AppError("BAD_REQUEST", "This text isn't saved yet. Try again in a moment.");
  }
  const title = pageTitleOrUntitled(page.title);
  const updatedAt = page.lastEditedAt ?? page.updatedAt;
  const base = sourceHref("page", { workspaceId, id: page.id });
  const candidates = blocks.slice(0, DRAFT_BLOCKS).map((block, index): Candidate & { blockId: string | null } => ({
    type: "page", refId: `${page.id}#${block.blockId ?? index}`, workspaceId, title, place: "Page", author: page.lastEditedLabel ?? page.createdByLabel,
    date: page.lastEditedAt ?? page.createdAt, updatedAt, text: trimTo(block.text, DRAFT_ITEM_CHARS),
    href: block.blockId ? `${base}#b-${encodeURIComponent(block.blockId)}` : base, blockId: block.blockId,
  }));
  const kept = fit(candidates) as (Candidate & { blockId: string | null })[];
  const sources = numberSources(kept.map((candidate): Candidate => {
    const { blockId, ...source } = candidate;
    void blockId;
    return source;
  }));
  const sent = kept.map((candidate, index) => ({ sourceId: sources[index]!.id, blockId: candidate.blockId, text: candidate.text }))
    .filter((block): block is DraftBlock => Boolean(block.blockId));
  return { sources, blocks: sent, conversationId: null };
}

export function selectionDraftSources(db: Db, viewer: Viewer, workspaceId: string, pageId: string, blockIds: string[]): Promise<DraftPack> {
  return pageDraftSources(db, viewer, workspaceId, pageId, blockIds);
}

// The block a proposal from a page keeps, and its quote (FR-34, H4 FR-30):
// a selection's first block with the selected text; a page's first block the
// question or outcome cites, else its first block.
export function pageTarget(blocks: DraftBlock[], kind: "page" | "selection", cited: string[]): { blockId: string; quote: string } | null {
  if (!blocks.length) return null;
  const citedBlock = kind === "page" ? blocks.find((block) => cited.includes(block.sourceId)) : undefined;
  const first = citedBlock ?? blocks[0]!;
  const text = kind === "selection" ? blocks.map((block) => block.text).join("\n") : first.text;
  const quote = text.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  return { blockId: first.blockId, quote: quote.length > PAGE_QUOTE_MAX ? `${quote.slice(0, PAGE_QUOTE_MAX - 1).trimEnd()}…` : quote };
}
