"use client";

import { GitPullRequestArrow, Quote, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { PROMOTE_SELECTION_MAX } from "@repo/validators/message";
import { recordHeading } from "@/components/decision/recordStyles";
import { trpc } from "@/lib/trpc/api-client";
import { firstLine } from "./timeline";

// Promote a message, or text selected in it, to a decision (real time FRD,
// F6, FR-26). Both open the H2 proposal form over the conversation with the
// source in the address (?fromMessage=&quote=), so a reload keeps it. The
// decision stores sourceMessageId, sourceConversationId and the quote; its
// record links back only for people who can read the conversation.

export type MessagePromotionSource = { messageId: string; quote: string | null };

const MESSAGE_ID = /^c[a-z0-9]{20,32}$/;
const QUESTION_MAX = 240;

const cleanQuote = (text: string) => text.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

export function messagePromoteHref(workspaceId: string, conversationId: string, messageId: string, quote?: string | null): string {
  const params = new URLSearchParams({ fromMessage: messageId });
  if (quote) params.set("quote", quote);
  return `/workspace/${workspaceId}/c/${conversationId}?${params.toString()}`;
}

// The address's source, or null when missing or malformed; a quote outside
// 1 to 1,000 characters is dropped and the whole message is quoted.
export function readMessagePromotion(params: Pick<URLSearchParams, "get"> | null): MessagePromotionSource | null {
  const messageId = params?.get("fromMessage");
  if (!messageId || !MESSAGE_ID.test(messageId)) return null;
  const quote = cleanQuote(params?.get("quote") ?? "");
  return { messageId, quote: quote && quote.length <= PROMOTE_SELECTION_MAX ? quote : null };
}

// The proposal form's prefill from a message (CreateDecisionForm's H3 slot):
// the source it sends instead of a discussion. The question comes from the
// quote, or from the message's first line once MessageSourceQuote loads it.
export function useMessagePrefill(params: Pick<URLSearchParams, "get"> | null) {
  const fromMessage = params?.get("fromMessage") ?? null;
  const quoteParam = params?.get("quote") ?? null;
  const parsed = useMemo(() => readMessagePromotion({ get: (key: string) => (key === "fromMessage" ? fromMessage : key === "quote" ? quoteParam : null) }), [fromMessage, quoteParam]);
  const [removed, setRemoved] = useState<string | null>(null);
  const source = parsed && removed !== parsed.messageId ? parsed : null;
  return {
    source,
    remove: () => setRemoved(source?.messageId ?? null),
    // What the proposal sends in place of sourceDiscussionId (exactly one source).
    input: source ? { sourceMessageId: source.messageId, ...(source.quote ? { sourceQuote: source.quote } : {}) } : null,
  };
}

// On the proposal form: the quoted message with its author and time; it
// suggests the question once (F6, step 2).
export function MessageSourceQuote({ workspaceId, prefill, onQuestion, disabled }: {
  workspaceId: string; prefill: ReturnType<typeof useMessagePrefill>; onQuestion: (question: string) => void; disabled?: boolean;
}) {
  if (!prefill.source) return null;
  return <LoadedMessageSource workspaceId={workspaceId} source={prefill.source} onRemove={prefill.remove} onQuestion={onQuestion} disabled={disabled} />;
}

function LoadedMessageSource({ workspaceId, source, onRemove, onQuestion, disabled }: {
  workspaceId: string; source: MessagePromotionSource; onRemove: () => void; onQuestion: (question: string) => void; disabled?: boolean;
}) {
  const message = trpc.message.get.useQuery({ workspaceId, messageId: source.messageId }, { retry: false });
  const quote = source.quote ?? message.data?.body.trim().slice(0, PROMOTE_SELECTION_MAX) ?? "";
  const filled = useRef<string | null>(null);
  const key = `${source.messageId}:${source.quote ?? ""}`;
  useEffect(() => {
    if (!quote || filled.current === key) return;
    filled.current = key;
    onQuestion(firstLine(quote, QUESTION_MAX));
  }, [key, quote, onQuestion]);

  if (message.error) {
    return <p role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-4 py-3 text-sm text-danger">
      The message you chose is no longer available. <button type="button" onClick={onRemove} className="font-semibold underline">Propose without it</button>
    </p>;
  }
  const at = message.data ? new Date(message.data.createdAt) : null;
  return <figure aria-label="Source of this proposal" className="rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
    <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
      <span className="inline-flex items-center gap-1.5">
        <Quote size={13} aria-hidden="true" />
        {message.data && at ? <>From a message by <strong className="font-semibold text-text-primary">{message.data.author.label}</strong> · <time dateTime={at.toISOString()}>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(at)}</time></> : "From a message"}
      </span>
      <button type="button" onClick={onRemove} disabled={disabled} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-semibold text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
        <X size={13} aria-hidden="true" /> Remove source
      </button>
    </figcaption>
    <blockquote className="mt-2 border-l-2 border-brand-link pl-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-text-secondary">
      {quote || <span className="text-text-muted">Loading the message...</span>}
    </blockquote>
  </figure>;
}

// The selection inside one message's text (F6, step 1), or null when it is
// empty, too long, or spans messages.
export function selectedMessageText(selection: Selection | null): { messageId: string; text: string; rect: DOMRect | null } | null {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const element = (node: Node | null) => (node instanceof Element ? node : node?.parentElement ?? null);
  const body = element(selection.anchorNode)?.closest("[data-message-body]");
  if (!body || body !== element(selection.focusNode)?.closest("[data-message-body]")) return null;
  const messageId = body.getAttribute("data-message-body") ?? "";
  const text = cleanQuote(selection.toString());
  if (!MESSAGE_ID.test(messageId) || !text || text.length > PROMOTE_SELECTION_MAX) return null;
  const range = selection.getRangeAt(0);
  return { messageId, text, rect: typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null };
}

// The small bar over a selection in a message: Promote selection.
export function PromoteSelectionBar({ workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<{ messageId: string; text: string; top: number; left: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (barRef.current?.contains(document.activeElement)) return;
        const found = selectedMessageText(document.getSelection());
        if (!found) { setPicked(null); return; }
        const rect = found.rect;
        setPicked({
          messageId: found.messageId,
          text: found.text,
          top: rect ? Math.max(8, rect.top - 48) : 72,
          left: rect ? Math.min(Math.max(8, rect.left + rect.width / 2 - 90), window.innerWidth - 188) : 16,
        });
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
      onClick={() => { const chosen = picked; setPicked(null); router.push(messagePromoteHref(workspaceId, conversationId, chosen.messageId, chosen.text), { scroll: false }); }}
      className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <GitPullRequestArrow size={15} aria-hidden="true" /> Promote selection
    </button>
  </div>;
}

export type MessageSourceValue = {
  visible: boolean;
  conversationId: string | null;
  messageId: string | null;
  title: string;
  quote: string | null;
} | null | undefined;

// The decision record's source when it came from a message (FR-26): "From a
// message in #x by …" with a link for people who can read the conversation,
// otherwise "From a private conversation"; the quote either way.
export function MessageSource({ workspaceId, source }: { workspaceId: string; source: MessageSourceValue }) {
  if (!source) return null;
  return <MessageSourceRecord workspaceId={workspaceId} source={source} />;
}

function MessageSourceRecord({ workspaceId, source }: { workspaceId: string; source: NonNullable<MessageSourceValue> }) {
  const message = trpc.message.get.useQuery(
    { workspaceId, messageId: source.messageId ?? "" },
    { enabled: Boolean(source.visible && source.messageId), retry: false },
  );
  const author = message.data?.author.label;
  const deleted = Boolean(message.data?.deletedAt) || (source.visible && !source.messageId);
  return <section aria-labelledby="decision-message-source-heading" className="min-w-0">
    <h2 id="decision-message-source-heading" className={recordHeading}>Source</h2>
    <figure className="mt-2.5 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
      <figcaption className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-muted">
        <Quote size={13} aria-hidden="true" />
        {!source.visible
          ? <span>From a private conversation</span>
          : <span>From a message in <strong className="font-semibold text-text-primary">{source.title}</strong>{author ? <> by <strong className="font-semibold text-text-primary">{author}</strong></> : null}{deleted ? " · The message was deleted" : null}</span>}
      </figcaption>
      {source.quote ? <blockquote className="mt-2 border-l-2 border-brand-link pl-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-text-secondary">{source.quote}</blockquote> : null}
      {source.visible && source.conversationId && source.messageId && !deleted
        ? <Link href={`/workspace/${workspaceId}/c/${source.conversationId}?m=${source.messageId}`} className="mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-brand-link hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">View the message</Link>
        : null}
    </figure>
  </section>;
}
