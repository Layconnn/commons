"use client";

import { useCallback, useEffect, useState } from "react";

import { useLiveNotices } from "@/components/live/LiveProvider";
import { TYPING_VISIBLE_MS } from "@/lib/realtime/limits";
import { trpc } from "@/lib/trpc/api-client";

import { typingLine } from "./presenceLabel";
import { usePresenceUserId } from "./PresenceProvider";

// "Ada is typing…" under the messages (real time FRD, F9; FR-33). Built from
// the ephemeral typing notices of this conversation: each person shows for 6
// seconds after their last notice, and goes at once when their message
// arrives. Never announced to screen readers (NFR-4), and it keeps its
// height so the composer doesn't jump.
export type TypingIndicatorProps = {
  workspaceId: string;
  conversationId: string;
  viewerId: string;
};

// userId → when they stop showing.
type Typists = Record<string, number>;

export function TypingIndicator({ workspaceId, conversationId, viewerId }: TypingIndicatorProps) {
  // Kept with its conversation, so moving to another starts empty.
  const [state, setState] = useState<{ conversationId: string; typists: Typists }>({ conversationId, typists: {} });
  const typists = state.conversationId === conversationId ? state.typists : {};
  const setTypists = useCallback((update: (current: Typists) => Typists) =>
    setState((current) => ({ conversationId, typists: update(current.conversationId === conversationId ? current.typists : {}) })), [conversationId]);
  // Your own notices come back on the workspace channel: never show them.
  const contextUserId = usePresenceUserId();
  const self = viewerId || contextUserId;

  useLiveNotices((notice) => {
    if (notice.t !== conversationId || !notice.by || notice.by === self) return;
    const by = notice.by;
    if (notice.k === "typing") setTypists((current) => ({ ...current, [by]: Date.now() + TYPING_VISIBLE_MS }));
    else if (notice.k === "message.created") setTypists((current) => {
      if (!(by in current)) return current;
      const next = { ...current };
      delete next[by];
      return next;
    });
  });

  // Drop people as their 6 seconds end.
  const ids = Object.keys(typists);
  const nextEnd = ids.length ? Math.min(...Object.values(typists)) : null;
  useEffect(() => {
    if (nextEnd === null) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      setTypists((current) => Object.fromEntries(Object.entries(current).filter(([, until]) => until > now)));
    }, Math.max(0, nextEnd - Date.now()));
    return () => clearTimeout(timer);
  }, [nextEnd, setTypists]);

  const names = useTypistNames(workspaceId, conversationId, ids);
  const line = typingLine(names);

  return <p data-testid="typing-indicator" className="min-h-5 min-w-0 truncate px-1 pb-1 text-xs italic text-text-muted">
    {line}
  </p>;
}

// Names from what the page already loaded: the conversation's people
// (direct and group messages), or the channel's members, fetched only once
// someone types.
function useTypistNames(workspaceId: string, conversationId: string, ids: string[]): string[] {
  const conversation = trpc.conversation.get.useQuery({ workspaceId, conversationId }, { enabled: ids.length > 0, retry: false, staleTime: 60_000 });
  const isChannel = conversation.data?.kind === "PUBLIC_CHANNEL" || conversation.data?.kind === "PRIVATE_CHANNEL";
  const members = trpc.channel.members.useQuery({ workspaceId, conversationId }, { enabled: ids.length > 0 && isChannel, retry: false, staleTime: 60_000 });
  const labels = new Map<string, string>();
  for (const person of conversation.data?.participants ?? []) labels.set(person.id, person.label);
  for (const person of members.data ?? []) labels.set(person.id, person.label);
  return ids.map((id) => labels.get(id) ?? "Someone");
}
