"use client";

import { useEffect } from "react";

import { trpc } from "@/lib/trpc/api-client";

// Roles and permissions on the client (H7 TDD, Client). permissions.changed
// refreshes all three queries in other tabs (lib/live/rules.ts); a change here
// refreshes them at once.
export function usePermissionsMatrix(workspaceId: string) {
  return trpc.permissions.matrix.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useExplain(workspaceId: string, userId: string | undefined) {
  return trpc.permissions.explain.useQuery({ workspaceId, userId: userId ?? "" }, { enabled: Boolean(workspaceId && userId), retry: false });
}

export function usePermissionActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const onSuccess = () => Promise.all([
    utils.permissions.matrix.invalidate({ workspaceId }),
    utils.permissions.mine.invalidate({ workspaceId }),
    utils.permissions.explain.invalidate(),
    utils.channel.creationPolicy.invalidate({ workspaceId }),
  ]);
  return {
    setLowestRole: trpc.permissions.setLowestRole.useMutation({ onSuccess }),
    addGrant: trpc.permissions.addGrant.useMutation({ onSuccess }),
    removeGrant: trpc.permissions.removeGrant.useMutation({ onSuccess }),
  };
}

export type Person = { userId: string; label: string; role: string };

// Every full member, by name, for the pickers: later pages load on their own.
export function usePeople(workspaceId: string, enabled = true): { people: Person[]; loading: boolean; failed: boolean } {
  const members = trpc.workspace.listMembers.useInfiniteQuery({ workspaceId, take: 100 }, {
    getNextPageParam: (page) => page.nextCursor ?? undefined, enabled: enabled && Boolean(workspaceId), staleTime: 30_000,
  });
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = members;
  useEffect(() => {
    if (enabled && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [enabled, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);
  const people = (members.data?.pages.flatMap((page) => page.items) ?? [])
    .map((member) => ({ userId: member.userId, label: member.user.name?.trim() || member.user.username, role: member.role as string }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return { people, loading: members.isLoading || Boolean(hasNextPage && !isFetchNextPageError), failed: Boolean(members.error) };
}

type Failure = { data?: { code?: string } | null; message?: string } | null;

// The server's own words for choices it refused; plain ones for the rest.
export function permissionError(error: Failure): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "FORBIDDEN") return "Only the workspace owner can change permissions.";
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a minute and try again.";
  if (code === "NOT_FOUND") return "That grant was already removed.";
  if ((code === "BAD_REQUEST" || code === "CONFLICT") && error.message) return error.message;
  return "Could not save. Please try again.";
}
