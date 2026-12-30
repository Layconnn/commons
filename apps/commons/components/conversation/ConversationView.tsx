"use client";

import { ArrowDown, LoaderCircle, RotateCw, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { ErrorState } from "@/components/common/StateNotice";
import { useLiveAnnounce } from "@/components/live/LiveProvider";
import { ConversationContext, useConversation, useConversationStore, type ConversationStore, type PendingMessage } from "@/hooks/useConversation";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { useScrollAnchor } from "@/lib/live/useLiveThread";
import { EMPTY_COPY, ERROR_COPY } from "@/lib/realtime/labels";
import { MessageItem } from "./MessageItem";
import { buildTimeline, firstUnreadId } from "./timeline";

// The conversation's message log (real time FRD, F5, FR-17, FR-24): day
// dividers, author grouping, the "New messages" line, the jump pill and older
// pages, appending through message.since on message.created. It reads the
// page's conversation store; on its own it makes one.
export type ConversationViewProps = {
  workspaceId: string;
  conversation: ConversationDetail;
  // A message to scroll to and highlight (?m= from a notification or a link).
  focusMessageId?: string | null;
};

const BOTTOM_SLACK_PX = 120;
const HIGHLIGHT_MS = 4_000;
// How many older pages a link to an old message may load to find it.
const FOCUS_PAGES_MAX = 10;

const atBottomNow = () => typeof window !== "undefined" && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - BOTTOM_SLACK_PX;
const scrollToBottom = () => window.scrollTo({ top: document.documentElement.scrollHeight });

export function ConversationView(props: ConversationViewProps) {
  const store = useConversationStore();
  if (store) return <ConversationLog {...props} store={store} />;
  return <StandaloneConversation {...props} />;
}

function StandaloneConversation(props: ConversationViewProps) {
  const { user } = useAuth();
  const store = useConversation(props.workspaceId, props.conversation, user?.id);
  return <ConversationContext.Provider value={store}><ConversationLog {...props} store={store} /></ConversationContext.Provider>;
}

function startCopy(conversation: ConversationDetail): string {
  if (conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL") return EMPTY_COPY.channel(conversation.name ?? "");
  if (conversation.self) return EMPTY_COPY.self;
  return EMPTY_COPY.direct(conversation.label);
}

function ConversationLog({ workspaceId, conversation, focusMessageId, store }: ConversationViewProps & { store: ConversationStore }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const viewerId = store.viewerId ?? user?.id ?? "";
  const workspace = useWorkspaceDetail(workspaceId);
  const canManage = workspace.data?.viewerRole === "OWNER" || workspace.data?.viewerRole === "ADMIN";
  const announce = useLiveAnnounce();
  const { pages, messages, pending } = store;
  const listRef = useRef<HTMLOListElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const positioned = useRef(false);
  const known = useRef<Set<string> | null>(null);
  const focusAttempts = useRef(0);
  const [unreadId, setUnreadId] = useState<string | null | undefined>(undefined);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const ready = pages.isSuccess;

  // The "New messages" line, fixed where it first was (FR-24).
  if (ready && unreadId === undefined) setUnreadId(firstUnreadId(messages, conversation.lastReadAt, viewerId));

  const entries = useMemo(() => buildTimeline(messages, { unreadId }), [messages, unreadId]);
  useScrollAnchor(listRef, entries);

  const highlight = useCallback((messageId: string) => {
    const element = document.getElementById(`message-${messageId}`);
    if (!element) return false;
    element.scrollIntoView({ block: "center" });
    element.focus({ preventScroll: true });
    requestAnimationFrame(() => setHighlightId(messageId));
    setTimeout(() => setHighlightId((current) => (current === messageId ? null : current)), HIGHLIGHT_MS);
    return true;
  }, []);

  // Opens at a linked message, else the first unread one, else the latest (F5).
  useLayoutEffect(() => {
    if (positioned.current || !ready || unreadId === undefined) return;
    if (focusMessageId && !messages.some((message) => message.id === focusMessageId)) {
      if (pages.hasNextPage && !pages.isFetchingNextPage && focusAttempts.current < FOCUS_PAGES_MAX) {
        focusAttempts.current += 1;
        void pages.fetchNextPage();
        return;
      }
      if (pages.hasNextPage || pages.isFetchingNextPage) return;
    }
    positioned.current = true;
    if (focusMessageId && highlight(focusMessageId)) return;
    const line = unreadId ? listRef.current?.querySelector<HTMLElement>("[data-unread-line]") : null;
    if (line) line.scrollIntoView({ block: "center" });
    else scrollToBottom();
    atBottom.current = atBottomNow();
  }, [ready, unreadId, focusMessageId, messages, pages, highlight]);

  // A later link (a quote, a notification) to a message on screen.
  useEffect(() => {
    if (positioned.current && focusMessageId) highlight(focusMessageId);
  }, [focusMessageId, highlight]);

  const readIfAtBottom = useCallback(() => {
    if (atBottom.current && document.visibilityState === "visible") store.markRead();
  }, [store]);

  useEffect(() => {
    const onScroll = () => {
      atBottom.current = atBottomNow();
      if (atBottom.current) {
        if (store.unseen.length) store.setUnseen([]);
        readIfAtBottom();
      }
    };
    const onVisible = () => readIfAtBottom();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [readIfAtBottom, store]);

  // New messages: follow along at the bottom, otherwise count them for the
  // pill; announce others' in batches (NFR-4).
  useLayoutEffect(() => {
    if (!ready) return;
    const ids = messages.map((message) => message.id);
    if (known.current === null) {
      known.current = new Set(ids);
      return;
    }
    const arrived = messages.filter((message) => !known.current!.has(message.id));
    for (const id of ids) known.current.add(id);
    if (!arrived.length) return;
    const newest = messages.at(-1)!;
    const fromOthers = arrived.filter((message) => message.author.id !== viewerId && message.kind !== "SYSTEM" && new Date(message.createdAt).getTime() >= new Date(newest.createdAt).getTime() - 60_000);
    for (const message of fromOthers) announce({ group: "message", from: message.author.label, place: conversation.label });
    const ownArrived = arrived.some((message) => message.author.id === viewerId);
    if (atBottom.current || ownArrived) scrollToBottom();
    else if (fromOthers.length) store.setUnseen([...store.unseen, ...fromOthers.map((message) => message.id)]);
  }, [messages, ready, viewerId, announce, conversation.label, store]);

  // Your own pending sends keep the bottom in view.
  useLayoutEffect(() => {
    if (pending.length) scrollToBottom();
  }, [pending.length]);

  useEffect(() => {
    if (ready && positioned.current) readIfAtBottom();
  }, [ready, messages, readIfAtBottom]);

  // Older pages load as the top comes into view, keeping the reader's place.
  useEffect(() => {
    const target = topRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting) && positioned.current && pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
    }, { rootMargin: "400px 0px 0px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [pages]);

  const openMessage = useCallback((messageId: string) => {
    if (highlight(messageId)) return;
    router.replace(`${pathname}?m=${messageId}`, { scroll: false });
  }, [highlight, router, pathname]);

  if (pages.error && !pages.data) {
    return <div className="py-6"><ErrorState title="Could not load messages" description="Please try again in a moment." onRetry={() => void pages.refetch()} retrying={pages.isFetching} /></div>;
  }

  return <div className="min-w-0 pb-3">
    <div ref={topRef} aria-hidden="true" />
    {pages.hasNextPage ? <div className="flex justify-center py-3">
      <button type="button" onClick={() => void pages.fetchNextPage()} disabled={pages.isFetchingNextPage} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-semibold text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
        {pages.isFetchingNextPage ? <><LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> Loading older messages…</> : "Load older messages"}
      </button>
    </div> : ready ? <div className="px-2 pb-4 pt-8 sm:px-4">
      <p className="m-0 font-serif text-[1.5rem] leading-tight text-text-primary">{conversation.label}</p>
      <p className="mt-1.5 max-w-[60ch] text-sm leading-6 text-text-secondary">{startCopy(conversation)}</p>
    </div> : null}
    {!ready ? <div role="status" aria-label="Loading messages" className="space-y-4 px-2 py-6">
      <span className="sr-only">Loading messages</span>
      {[1, 2, 3].map((item) => <div key={item} aria-hidden="true" className="flex gap-3">
        <span className="size-10 shrink-0 animate-pulse rounded-full bg-surface-active" />
        <span className="min-w-0 flex-1 space-y-2"><span className="block h-3 w-40 animate-pulse rounded-sm bg-surface-active" /><span className="block h-4 w-[min(28rem,85%)] animate-pulse rounded-sm bg-surface-subtle" /></span>
      </div>)}
    </div> : null}
    <div role="log" aria-label={`Messages in ${conversation.label}`} aria-live="off">
      <ol ref={listRef} className="m-0 list-none p-0">
        {entries.map((entry) => {
          if (entry.type === "day") return <li key={entry.key} className="flex items-center gap-3 py-2">
            <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
            <h2 className="m-0 rounded-full border border-border-subtle bg-canvas px-3 py-0.5 text-xs font-semibold text-text-secondary"><time dateTime={entry.date.toISOString().slice(0, 10)}>{entry.label}</time></h2>
            <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
          </li>;
          if (entry.type === "unread") return <li key="unread" data-unread-line="" className="flex items-center gap-3 py-1.5">
            <span aria-hidden="true" className="h-px flex-1 bg-danger" />
            <span className="text-xs font-semibold text-danger">New messages</span>
          </li>;
          return <li key={entry.key} data-live-id={entry.message.id}>
            <MessageItem
              workspaceId={workspaceId}
              conversationKind={conversation.kind}
              message={entry.message}
              grouped={entry.grouped}
              viewerId={viewerId}
              canManage={canManage}
              participant={conversation.participant}
              canPost={conversation.can.post}
              highlighted={highlightId === entry.message.id}
              onOpenMessage={openMessage}
            />
          </li>;
        })}
        {pending.map((item) => <li key={item.nonce} data-live-id={item.nonce}><PendingMessageItem item={item} onRetry={() => store.retry(item.nonce)} onDiscard={() => store.discard(item.nonce)} /></li>)}
      </ol>
    </div>
  </div>;
}

// An optimistic send: "Sending…", or "Not sent. Retry" with the text kept (F5).
function PendingMessageItem({ item, onRetry, onDiscard }: { item: PendingMessage; onRetry: () => void; onDiscard: () => void }) {
  const failed = item.status === "failed";
  return <article aria-label={failed ? "Message not sent" : "Sending message"} className="flex min-w-0 gap-3 rounded-lg px-2 py-0.5 sm:gap-3.5">
    <div className="w-9 shrink-0 sm:w-10" />
    <div className={`min-w-0 flex-1 ${failed ? "" : "opacity-70"}`}>
      {item.replyTo ? <p className="mb-1 truncate text-xs text-text-muted">Replying to {item.replyTo.authorLabel}</p> : null}
      <p className="m-0 whitespace-pre-wrap text-[0.9375rem] leading-6 text-text-primary wrap-anywhere">{item.body || `${item.attachments.length || item.attachmentIds.length} file${(item.attachments.length || item.attachmentIds.length) === 1 ? "" : "s"}`}</p>
      {failed ? <p role="alert" className="m-0 mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-danger">
        <span>{item.error ?? ERROR_COPY.sendFailed.replace(" Retry", "")}</span>
        <button type="button" onClick={onRetry} className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 font-semibold underline hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"><RotateCw size={12} aria-hidden="true" /> Retry</button>
        <button type="button" onClick={onDiscard} className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 font-semibold text-text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"><X size={12} aria-hidden="true" /> Discard</button>
      </p> : <p className="m-0 text-xs text-text-muted" role="status">Sending…</p>}
    </div>
  </article>;
}

// Above the composer: "3 new messages" while scrolled up; choosing it jumps
// to the latest (F5).
export function JumpToLatest({ store }: { store: ConversationStore }) {
  if (!store.unseen.length) return null;
  const count = store.unseen.length;
  return <button
    type="button"
    onClick={() => { scrollToBottom(); store.setUnseen([]); }}
    className="canopy-pop absolute -top-12 left-1/2 z-10 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full bg-brand-action px-3.5 text-xs font-semibold text-on-brand-action shadow-float hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
  >
    <ArrowDown size={14} aria-hidden="true" /> {count === 1 ? "1 new message" : `${count} new messages`} · Jump to latest
  </button>;
}
