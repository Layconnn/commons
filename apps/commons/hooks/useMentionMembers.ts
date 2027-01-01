"use client";

import { createContext, useContext } from "react";

import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { trpc } from "@/lib/trpc/api-client";

export type MentionPerson = { id: string; name: string | null; username: string; avatarKey: string | null };
// People the place adds to the workspace's members, or the only ones there
// (H7 FR-24: a guest finds only the people in the channel they write in).
export type MentionScope = { only: boolean; people: MentionPerson[] };
export const MentionScopeContext = createContext<MentionScope | null>(null);

const MAX_OPTIONS = 8;

export function useMentionMembers(workspaceId: string, query: string, enabled: boolean) {
  const scope = useContext(MentionScopeContext);
  const viewerIsGuest = useViewerIsGuest();
  const only = viewerIsGuest || Boolean(scope?.only);
  const search = trpc.workspace.searchMentionMembers.useQuery(
    { workspaceId, query },
    { enabled: enabled && !only && Boolean(workspaceId), staleTime: 0, refetchOnWindowFocus: true },
  );
  if (!only && !scope?.people.length) return search;

  const wanted = query.toLowerCase();
  const here = (scope?.people ?? []).filter((person) => person.username.toLowerCase().includes(wanted) || person.name?.toLowerCase().includes(wanted));
  const merge = (members: MentionPerson[] | undefined) => (members ? [...here.filter((person) => !members.some((member) => member.id === person.id)), ...members].slice(0, MAX_OPTIONS) : undefined);
  if (only) {
    const data = merge([]);
    return { data, isLoading: false, isFetching: false, isError: false, refetch: async () => ({ data, isError: false }) };
  }
  return {
    data: merge(search.data),
    isLoading: search.isLoading,
    isFetching: search.isFetching,
    isError: search.isError,
    refetch: async () => {
      const latest = await search.refetch();
      return { data: merge(latest.data), isError: latest.isError };
    },
  };
}
