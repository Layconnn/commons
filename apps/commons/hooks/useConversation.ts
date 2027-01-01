"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { MESSAGE_SINCE_MAX, type MessageAttachment, type MessageItem } from "@repo/validators/message";
import { byTime } from "@/components/conversation/timeline";
import { useLiveNotices } from "@/components/live/LiveProvider";
import { trpc } from "@/lib/trpc/api-client";
import type { MentionNotices } from "@/server/services/message.service";

// One conversation's messages in the browser (real time TDD, Client; FRD
// F5, FR-16, FR-17, FR-24, NFR-12): the newest page and older pages from
// message.list, messages appended through message.since on message.created
// (message.list is never refetched by notices), single messages refreshed
// through message.get on message.updated, optimistic sends keyed by their
// client nonce, and the read point moved when the reader is at the bottom.
// The conversation page provides it to the view and the composer.

export type PendingMessage = {
  nonce: string;
  body: string;
  replyTo: MessageItem["replyTo"];
  attachmentIds: string[];
  attachments: MessageAttachment[];
  createdAt: Date;
  status: "sending" | "failed";
  error: string | null;
};

type Extra = { item: MessageItem; at: number };

export type SendDraft = { body: string; replyTo?: MessageItem | null; attachmentIds?: string[]; attachments?: MessageAttachment[] };

const errorText = (error: unknown) => {
  const data = (error as { data?: { code?: string } } | null)?.data;
  const message = (error as { message?: string } | null)?.message;
  if (data?.code === "BAD_REQUEST" && message) return message;
  if (data?.code === "FORBIDDEN" && message) return message;
  if (data?.code === "TOO_MANY_REQUESTS") return "You're sending quickly. Wait a moment, then retry.";
  return null;
};

export function useConversation(workspaceId: string, conversation: Pick<ConversationDetail, "id" | "label" | "participant" | "lastReadAt">, viewerId: string | undefined) {
  const conversationId = conversation.id;
  const utils = trpc.useUtils();
  const pages = trpc.message.list.useInfiniteQuery(
    { workspaceId, conversationId },
    { getNextPageParam: (page) => page.nextCursor ?? undefined, refetchOnWindowFocus: false },
  );
  const sendMutation = trpc.message.send.useMutation();
  const markReadMutation = trpc.conversation.markRead.useMutation();
  const [extra, setExtra] = useState<Map<string, Extra>>(() => new Map());
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notices, setNotices] = useState<MentionNotices | null>(null);
  // Messages from others that arrived while the reader was scrolled up (the
  // "Jump to latest" pill under the log, F5).
  const [unseen, setUnseen] = useState<string[]>([]);
  // "Mark unread" holds the automatic read until the reader sends or reopens.
  const holdRead = useRef(false);
  const markedId = useRef<string | null>(null);

  const remember = useCallback((items: MessageItem[]) => {
    if (!items.length) return;
    const at = Date.now();
    setExtra((current) => {
      const next = new Map(current);
      for (const item of items) next.set(item.id, { item, at });
      return next;
    });
  }, []);

  // Page items, with anything fetched since the pages loaded on top.
  const pageItems = useMemo(() => pages.data?.pages.flatMap((page) => page.items) ?? [], [pages.data]);
  const messages = useMemo(() => {
    const byId = new Map(pageItems.map((item) => [item.id, item]));
    for (const [id, entry] of extra) {
      if (!byId.has(id) || entry.at > pages.dataUpdatedAt) byId.set(id, entry.item);
    }
    return [...byId.values()].sort(byTime);
  }, [pageItems, extra, pages.dataUpdatedAt]);

  // An optimistic message leaves once the stored one (same nonce) is here.
  const visiblePending = useMemo(() => {
    const landed = new Set(messages.map((message) => message.clientNonce).filter(Boolean));
    return pending.filter((item) => !landed.has(item.nonce));
  }, [messages, pending]);

  const newestId = useRef<string | null>(null);
  newestId.current = messages.at(-1)?.id ?? null;

  // Appends what is new (message.created). One fetch at a time; a notice
  // during a fetch runs one more.
  const syncing = useRef(false);
  const again = useRef(false);
  const fetchNew = useCallback(async () => {
    if (syncing.current) { again.current = true; return; }
    syncing.current = true;
    try {
      do {
        again.current = false;
        const afterId = newestId.current;
        if (!afterId) { await pages.refetch(); continue; }
        const items = await utils.client.message.since.query({ workspaceId, conversationId, afterId });
        remember(items);
        if (items.length >= MESSAGE_SINCE_MAX) {
          newestId.current = items.at(-1)?.id ?? afterId;
          again.current = true;
        }
      } while (again.current);
    } catch {
      // The next notice, refocus or reconnect catches up.
    } finally {
      syncing.current = false;
    }
  }, [utils, workspaceId, conversationId, remember, pages]);

  const loaded = useRef<MessageItem[]>([]);
  loaded.current = messages;
  const refreshOne = useCallback(async (messageId: string) => {
    if (!loaded.current.some((message) => message.id === messageId)) return;
    try {
      const item = await utils.client.message.get.query({ workspaceId, messageId });
      // Quotes of it follow an edit or a deletion (FR-22).
      const replies = loaded.current.filter((message) => message.replyTo?.id === messageId).map((message) => ({
        ...message,
        replyTo: { ...message.replyTo!, deleted: Boolean(item.deletedAt), preview: item.deletedAt ? "" : item.body.replace(/\s+/g, " ").trim().slice(0, 200) },
      }));
      remember([item, ...replies]);
    } catch {
      // Gone or no longer visible: the next page load settles it.
    }
  }, [utils, workspaceId, remember]);

  const dropDeleted = useCallback(async () => {
    const started = Date.now();
    const result = await pages.refetch();
    // The pages hold what is left; keep only what arrived while they loaded.
    if (!result.error) setExtra((current) => new Map([...current].filter(([, entry]) => entry.at >= started)));
  }, [pages]);

  useLiveNotices((notice) => {
    if (notice.t !== conversationId) return;
    if (notice.k === "message.created") void fetchNew();
    else if (notice.k === "message.updated" && notice.c) void refreshOne(notice.c);
    // Commons itself changed it: message retention deleted old messages (H7 FR-71).
    else if (notice.k === "conversation.changed" && !notice.by) void dropDeleted();
  });

  const post = useCallback(async (item: PendingMessage) => {
    setPending((current) => [...current.filter((entry) => entry.nonce !== item.nonce), { ...item, status: "sending", error: null }]);
    try {
      const sent = await sendMutation.mutateAsync({
        workspaceId, conversationId, body: item.body, kind: "USER", clientNonce: item.nonce,
        ...(item.replyTo ? { replyToId: item.replyTo.id } : {}),
        ...(item.attachmentIds.length ? { attachmentIds: item.attachmentIds } : {}),
      });
      const { mentionNotices, ...message } = sent;
      remember([message]);
      setPending((current) => current.filter((entry) => entry.nonce !== item.nonce));
      if (mentionNotices.notInConversation.length || mentionNotices.cannotSee.length) setNotices(mentionNotices);
      // Sending reads the conversation, so the reader's own read point moves on.
      holdRead.current = false;
      return message;
    } catch (error) {
      setPending((current) => current.map((entry) => (entry.nonce === item.nonce ? { ...entry, status: "failed", error: errorText(error) } : entry)));
      return null;
    }
  }, [sendMutation, workspaceId, conversationId, remember]);

  const send = useCallback((draft: SendDraft) => {
    const item: PendingMessage = {
      nonce: crypto.randomUUID(),
      body: draft.body,
      replyTo: draft.replyTo ? { id: draft.replyTo.id, authorLabel: draft.replyTo.author.label, preview: draft.replyTo.body.slice(0, 200), deleted: Boolean(draft.replyTo.deletedAt) } : null,
      attachmentIds: draft.attachmentIds ?? [],
      attachments: draft.attachments ?? [],
      createdAt: new Date(),
      status: "sending",
      error: null,
    };
    setReplyTo(null);
    return post(item);
  }, [post]);

  // The same nonce, so a send that did land is not stored twice (NFR-12).
  const retry = useCallback((nonce: string) => {
    const item = pending.find((entry) => entry.nonce === nonce);
    if (item) void post(item);
  }, [pending, post]);
  const discard = useCallback((nonce: string) => setPending((current) => current.filter((entry) => entry.nonce !== nonce)), []);

  // Read up to the newest message when the reader is at the bottom and the
  // page is visible (FR-24); "Mark unread" holds this until they send or
  // open the conversation again.
  const markRead = useCallback(() => {
    if (!conversation.participant || holdRead.current) return;
    const newest = newestId.current;
    if (!newest || markedId.current === newest || markReadMutation.isPending) return;
    markedId.current = newest;
    markReadMutation.mutate({ workspaceId, conversationId, messageId: newest }, { onError: () => { markedId.current = null; } });
  }, [conversation.participant, markReadMutation, workspaceId, conversationId]);
  const holdReading = useCallback(() => { holdRead.current = true; }, []);

  // The last message the viewer can edit (Up in an empty composer, F5).
  const lastOwnId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!;
      if (message.author.id === viewerId && (message.kind === "USER" || message.kind === "ME") && !message.deletedAt) return message.id;
    }
    return null;
  }, [messages, viewerId]);

  // A new conversation starts clean.
  useEffect(() => {
    setExtra(new Map());
    setPending([]);
    setReplyTo(null);
    setEditingId(null);
    setNotices(null);
    setUnseen([]);
    holdRead.current = false;
    markedId.current = null;
  }, [conversationId]);

  return {
    workspaceId,
    conversationId,
    label: conversation.label,
    viewerId,
    pages,
    messages,
    pending: visiblePending,
    send,
    sending: sendMutation.isPending,
    retry,
    discard,
    remember,
    fetchNew,
    markRead,
    holdReading,
    replyTo,
    setReplyTo,
    editingId,
    setEditingId,
    lastOwnId,
    notices,
    dismissNotices: () => setNotices(null),
    unseen,
    setUnseen,
  };
}

export type ConversationStore = ReturnType<typeof useConversation>;

export const ConversationContext = createContext<ConversationStore | null>(null);

// The page's conversation, for the view, the composer and the message menus.
export function useConversationStore(): ConversationStore | null {
  return useContext(ConversationContext);
}
