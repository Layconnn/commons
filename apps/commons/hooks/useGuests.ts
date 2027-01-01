"use client";

import { trpc } from "@/lib/trpc/api-client";

// Guests (H7 TDD, Guests). Every query follows guest.changed live
// (lib/live/rules.ts); the mutations refresh the viewer's own screen at once.

const refused = (code: string | undefined) => code === "NOT_FOUND" || code === "FORBIDDEN" || code === "UNAUTHORIZED";

// What is shared with the viewer here. `guest` is false once they are not in
// the workspace any more, even while an older answer is cached.
export function useSharedWithMe(workspaceId: string | undefined, enabled = true) {
  const query = trpc.guest.sharedWithMe.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: enabled && Boolean(workspaceId), retry: false });
  const ended = refused(query.error?.data?.code);
  return { data: ended ? undefined : query.data, error: query.error, isLoading: query.isLoading, isFetching: query.isFetching, refetch: query.refetch };
}

export function useGuestLabels(workspaceId: string | undefined) {
  return trpc.guest.labels.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: Boolean(workspaceId), staleTime: 60_000, retry: false });
}

export function useGuestList(workspaceId: string) {
  return trpc.guest.list.useQuery({ workspaceId }, { enabled: Boolean(workspaceId), retry: false });
}

export function useGrantTargets(workspaceId: string, query: string) {
  return trpc.guest.grantTargets.useQuery({ workspaceId, query }, { enabled: Boolean(workspaceId), placeholderData: (previous) => previous });
}

export function useGuestActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const onSettled = () => { void utils.guest.list.invalidate({ workspaceId }); };
  return {
    invite: trpc.guest.invite.useMutation({ onSettled }),
    revokeInvite: trpc.guest.revokeInvite.useMutation({ onSettled }),
    addGrant: trpc.guest.addGrant.useMutation({ onSettled }),
    removeGrant: trpc.guest.removeGrant.useMutation({ onSettled }),
    setExpiry: trpc.guest.setExpiry.useMutation({ onSettled }),
    promote: trpc.guest.promote.useMutation({ onSettled }),
    remove: trpc.guest.remove.useMutation({ onSettled }),
  };
}
