"use client";

import type { ConversationSummary } from "@repo/validators/conversation";

import { trpc } from "@/lib/trpc/api-client";

// Channels (real time FRD, F1 to F3, FR-1 to FR-10). Every change refreshes
// this tab's lists at once; other tabs and other members follow through the
// conversation.changed and message.created notices (live rules).

export type SidebarChannel = Pick<ConversationSummary, "id" | "name" | "kind" | "isGeneral" | "archived" | "unreadCount" | "mentionCount" | "notifyLevel">;

// The channels you take part in, for the sidebar (FR-10). conversation.list
// carries unread and mention counts; until it answers (or where it is not
// available) the joined public channels from Browse stand in, without counts.
export function useSidebarChannels(workspaceId: string | undefined) {
  const enabled = Boolean(workspaceId);
  const input = { workspaceId: workspaceId ?? "" };
  const conversations = trpc.conversation.list.useQuery(input, { enabled, retry: false });
  const fallback = trpc.channel.browse.useQuery(input, { enabled: enabled && Boolean(conversations.error), retry: false });
  const channels: SidebarChannel[] | undefined = conversations.data
    ? conversations.data
      .filter((item) => (item.kind === "PUBLIC_CHANNEL" || item.kind === "PRIVATE_CHANNEL") && !item.archived)
      .sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral) || (a.name ?? "").localeCompare(b.name ?? ""))
    : fallback.data
      ?.filter((item) => item.joined)
      .map((item) => ({ id: item.id, name: item.name, kind: "PUBLIC_CHANNEL" as const, isGeneral: item.name === "general", archived: false, unreadCount: 0, mentionCount: 0, notifyLevel: "MENTIONS" as const }));
  const loading = conversations.isLoading || (Boolean(conversations.error) && fallback.isLoading);
  const failed = Boolean(conversations.error) && Boolean(fallback.error);
  return { channels, loading, failed };
}

export function useChannelCreationPolicy(workspaceId: string | undefined) {
  return trpc.channel.creationPolicy.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: Boolean(workspaceId), retry: false });
}

export function useChannelMembers(workspaceId: string, conversationId: string, enabled = true) {
  return trpc.channel.members.useQuery({ workspaceId, conversationId }, { enabled });
}

export function useChannelActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = (conversationId?: string) => {
    void utils.conversation.list.invalidate({ workspaceId });
    void utils.channel.browse.invalidate({ workspaceId });
    if (conversationId) {
      void utils.conversation.get.invalidate({ workspaceId, conversationId });
      void utils.channel.members.invalidate({ workspaceId, conversationId });
    }
  };
  const onSettled = (_data: unknown, _error: unknown, input: { conversationId?: string }) => refresh(input.conversationId);
  return {
    create: trpc.channel.create.useMutation({ onSuccess: () => refresh() }),
    join: trpc.channel.join.useMutation({ onSettled }),
    leave: trpc.channel.leave.useMutation({ onSettled }),
    addMembers: trpc.channel.addMembers.useMutation({ onSettled }),
    removeMember: trpc.channel.removeMember.useMutation({ onSettled }),
    update: trpc.channel.update.useMutation({ onSettled }),
    archive: trpc.channel.archive.useMutation({ onSettled }),
    unarchive: trpc.channel.unarchive.useMutation({ onSettled }),
    setCreationPolicy: trpc.channel.setCreationPolicy.useMutation({
      onSuccess: (data) => utils.channel.creationPolicy.setData({ workspaceId }, data),
    }),
  };
}
