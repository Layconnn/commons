"use client";

import { useMemo } from "react";

import type { CommandChannel, CommandPerson } from "@/components/command/commandItems";
import { trpc } from "@/lib/trpc/api-client";

// What the command palette lists for the current workspace (real time FRD,
// FR-29): public channels from Browse, private channels you are in from your
// conversations, and members matching what you type. Each source is optional:
// a failure (or a feature not yet on this server) leaves the palette working
// without it. Lists follow live updates through the channel and conversation rules.
export function useCommandDirectory(workspaceId: string | undefined, enabled: boolean, peopleQuery: string) {
  const on = Boolean(enabled && workspaceId);
  const input = { workspaceId: workspaceId ?? "" };
  const browse = trpc.channel.browse.useQuery(input, { enabled: on, retry: false, staleTime: 30_000 });
  const conversations = trpc.conversation.list.useQuery(input, { enabled: on, retry: false, staleTime: 30_000 });
  const members = trpc.workspace.searchMentionMembers.useQuery({ ...input, query: peopleQuery }, { enabled: on, retry: false, placeholderData: (previous) => previous });
  const openDirect = trpc.direct.open.useMutation();

  const channels = useMemo<CommandChannel[]>(() => {
    const byId = new Map<string, CommandChannel>();
    for (const channel of browse.data ?? []) byId.set(channel.id, { id: channel.id, name: channel.name, private: false, joined: channel.joined, archived: Boolean(channel.archivedAt) });
    for (const item of conversations.data ?? []) {
      if ((item.kind !== "PUBLIC_CHANNEL" && item.kind !== "PRIVATE_CHANNEL") || !item.name) continue;
      byId.set(item.id, { id: item.id, name: item.name, private: item.kind === "PRIVATE_CHANNEL", joined: true, archived: item.archived });
    }
    return [...byId.values()];
  }, [browse.data, conversations.data]);

  const people = useMemo<CommandPerson[]>(
    () => (members.data ?? []).map((person) => ({ id: person.id, label: person.name?.trim() || person.username, username: person.username })),
    [members.data],
  );

  return { channels, people, openDirect: openDirect.mutateAsync };
}
