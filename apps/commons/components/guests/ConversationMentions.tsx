"use client";

import { useMemo, type ReactNode } from "react";

import type { ConversationKind } from "@repo/validators/conversation";
import { MentionScopeContext, type MentionScope } from "@/hooks/useMentionMembers";
import { trpc } from "@/lib/trpc/api-client";

import { useViewerIsGuest } from "./GuestContext";

// Who @ finds while writing in a channel (H7 FR-24): a guest finds only the
// people in it, and members find its guests too, who are in no directory.
export function ConversationMentions({ workspaceId, conversationId, kind, children }: { workspaceId: string; conversationId: string; kind: ConversationKind; children: ReactNode }) {
  const viewerIsGuest = useViewerIsGuest();
  const isChannel = kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";
  const members = trpc.channel.members.useQuery({ workspaceId, conversationId }, { enabled: isChannel, staleTime: 60_000, retry: false });
  const people = members.data;
  const scope = useMemo<MentionScope>(() => ({
    only: viewerIsGuest,
    people: (people ?? []).flatMap((person) => (person.username && (viewerIsGuest || person.role === "GUEST") ? [{ id: person.id, name: person.label, username: person.username, avatarKey: person.avatarKey }] : [])),
  }), [people, viewerIsGuest]);
  return <MentionScopeContext.Provider value={scope}>{children}</MentionScopeContext.Provider>;
}
