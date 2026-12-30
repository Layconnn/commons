"use client";

import { Menu } from "@chakra-ui/react";
import { GitPullRequestArrow, Quote, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { menuItemClasses } from "@/components/ui/overlay";
import { trpc } from "@/lib/trpc/api-client";
import { resolveUserIdentity } from "@/lib/user-identity";

// Promote a reply, or text selected in it, to a decision (signature depth
// FRD, F1, FR-1 to FR-3). Both open the discussion's proposal form with the
// source in the address (?fromComment=&quote=), so a reload or a shared link
// keeps it; the form quotes the source and sends it with the proposal.

export const PROMOTE_QUOTE_LIMIT = 1000;
export const PROMOTE_QUESTION_LIMIT = 240;

export type PromotionSource = { commentId: string; quote: string | null };

const COMMENT_ID = /^c[a-z0-9]{20,32}$/;

// Collapses a selection's whitespace the way it reads on screen.
export function cleanQuote(text: string): string {
  return text.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

export function promoteHref(workspaceId: string, discussionId: string, commentId: string, quote?: string | null): string {
  const params = new URLSearchParams({ fromComment: commentId });
  if (quote) params.set("quote", quote);
  return `/workspace/${workspaceId}/discussions/${discussionId}?${params.toString()}#decision-proposal`;
}

// The address's source, or null when it is missing or malformed. A quote
// outside 1 to 1,000 characters is dropped and the whole reply is quoted.
export function readPromotionSource(params: Pick<URLSearchParams, "get"> | null): PromotionSource | null {
  const commentId = params?.get("fromComment");
  if (!commentId || !COMMENT_ID.test(commentId)) return null;
  const quote = cleanQuote(params?.get("quote") ?? "");
  return { commentId, quote: quote && quote.length <= PROMOTE_QUOTE_LIMIT ? quote : null };
}

// The proposal's question: the first line of the selection or the reply, up
// to 240 characters (F1, step 2).
export function promotionQuestion(text: string): string {
  const line = text.split("\n").map((part) => part.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return line.length > PROMOTE_QUESTION_LIMIT ? `${line.slice(0, PROMOTE_QUESTION_LIMIT - 1).trimEnd()}…` : line;
}

export function usePromotionSource(): PromotionSource | null {
  const params = useSearchParams();
  const commentId = params?.get("fromComment") ?? null;
  const quote = params?.get("quote") ?? null;
  return useMemo(() => readPromotionSource({ get: (key: string) => (key === "fromComment" ? commentId : key === "quote" ? quote : null) }), [commentId, quote]);
}

// The reply's menu item (FR-1). Every member who can act may promote.
export function PromoteMenuItem({ workspaceId, discussionId, commentId }: { workspaceId: string; discussionId: string; commentId: string }) {
  const router = useRouter();
  return <Menu.Item value="promote" onSelect={() => router.push(promoteHref(workspaceId, discussionId, commentId), { scroll: false })} unstyled className={`${menuItemClasses} cursor-pointer`}>
    <GitPullRequestArrow size={15} aria-hidden="true" /> Promote to decision
  </Menu.Item>;
}

// The selection inside one reply's rendered text (FR-2), or null when it is
// empty, too long, or spans replies or anything else on the page.
export function selectedCommentText(selection: Selection | null): { commentId: string; text: string; rect: DOMRect | null } | null {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const element = (node: Node | null) => (node instanceof Element ? node : node?.parentElement ?? null);
  const body = element(selection.anchorNode)?.closest(".md");
  if (!body || body !== element(selection.focusNode)?.closest(".md")) return null;
  const item = body.closest("li[data-live-id]");
  // The reply's own text: its article, not a form or a nested reply's.
  if (!item || body.closest("article")?.parentElement !== item || body.closest("form")) return null;
  const commentId = item.getAttribute("data-live-id") ?? "";
  const text = cleanQuote(selection.toString());
  if (!COMMENT_ID.test(commentId) || !text || text.length > PROMOTE_QUOTE_LIMIT) return null;
  const range = selection.getRangeAt(0);
  return { commentId, text, rect: typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null };
}

// The small bar over a selection in a reply: Promote selection. It keeps the
// selection on press, and Escape or a new selection dismisses it.
export function PromoteSelectionBar({ workspaceId, discussionId }: { workspaceId: string; discussionId: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<{ commentId: string; text: string; top: number; left: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Moving focus to the bar must not drop what was picked.
        if (barRef.current?.contains(document.activeElement)) return;
        const found = selectedCommentText(document.getSelection());
        if (!found) { setPicked(null); return; }
        const rect = found.rect;
        const top = rect ? Math.max(8, rect.top - 48) : 72;
        const left = rect ? Math.min(Math.max(8, rect.left + rect.width / 2 - 90), window.innerWidth - 188) : 16;
        setPicked({ commentId: found.commentId, text: found.text, top, left });
      });
    };
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape") setPicked(null); };
    document.addEventListener("selectionchange", update);
    document.addEventListener("keydown", dismiss);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("keydown", dismiss);
      window.removeEventListener("scroll", update);
    };
  }, []);

  if (!picked) return null;
  return <div ref={barRef} role="toolbar" aria-label="Selected text" className="canopy-pop fixed z-40 flex items-center gap-1 rounded-xl border border-border bg-surface p-1 shadow-float" style={{ top: picked.top, left: picked.left }}>
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { const chosen = picked; setPicked(null); router.push(promoteHref(workspaceId, discussionId, chosen.commentId, chosen.text), { scroll: false }); }}
      className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <GitPullRequestArrow size={15} aria-hidden="true" /> Promote selection
    </button>
  </div>;
}

// On the proposal form: the quoted source with its author and time, and the
// question prefilled once from it (F1, step 2). Removing it proposes without
// a source.
export function PromotionSourceQuote({ source, onQuestion, onRemove, disabled }: {
  source: PromotionSource; onQuestion: (question: string) => void; onRemove: () => void; disabled?: boolean;
}) {
  const comment = trpc.comment.getById.useQuery({ commentId: source.commentId }, { retry: false });
  const filled = useRef<string | null>(null);
  const quote = source.quote ?? comment.data?.body.trim().slice(0, PROMOTE_QUOTE_LIMIT) ?? "";
  const key = `${source.commentId}:${source.quote ?? ""}`;
  useEffect(() => {
    if (!quote || filled.current === key) return;
    filled.current = key;
    onQuestion(promotionQuestion(quote));
  }, [key, quote, onQuestion]);

  if (comment.error) {
    return <p role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-4 py-3 text-sm text-danger">
      The reply you chose is no longer available. <button type="button" onClick={onRemove} className="font-semibold underline">Propose without it</button>
    </p>;
  }
  const author = comment.data ? resolveUserIdentity(comment.data.author).label : null;
  const at = comment.data ? new Date(comment.data.createdAt) : null;
  return <figure aria-label="Source of this proposal" className="rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
    <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
      <span className="inline-flex items-center gap-1.5">
        <Quote size={13} aria-hidden="true" />
        {author && at ? <>From a comment by <strong className="font-semibold text-text-primary">{author}</strong> · <time dateTime={at.toISOString()}>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(at)}</time></> : "From a comment"}
      </span>
      <button type="button" onClick={onRemove} disabled={disabled} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-semibold text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
        <X size={13} aria-hidden="true" /> Remove source
      </button>
    </figcaption>
    <blockquote className="mt-2 border-l-2 border-brand-link pl-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-text-secondary">
      {quote || <span className="text-text-muted">Loading the reply...</span>}
    </blockquote>
  </figure>;
}
