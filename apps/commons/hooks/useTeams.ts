"use client";

import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { trpc } from "@/lib/trpc/api-client";

// Teams on the client (H7 FRD, F2, FR-7 to FR-13). Other tabs and people
// follow through team.changed and conversation.changed (lib/live/rules.ts);
// this tab refreshes what a change touches as soon as it succeeds.

type MutationError = { data?: { code?: string } | null; message?: string } | null | undefined;

// The server's own words for refusals people can act on, a calm fallback for the rest.
export function teamError(error: MutationError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a moment and try again.";
  if (code === "UNAUTHORIZED") return "Your session ended. Sign in again to continue.";
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  return code === "BAD_REQUEST" || code === "CONFLICT" || code === "FORBIDDEN" || code === "NOT_FOUND" ? sentence ?? fallback : fallback;
}

export function useTeams(workspaceId: string, options: { archived?: boolean; enabled?: boolean } = {}) {
  // Guests cannot see teams (FR-13).
  const guest = useViewerIsGuest();
  return trpc.team.list.useQuery({ workspaceId, ...(options.archived ? { archived: true } : {}) }, { enabled: Boolean(workspaceId) && !guest && options.enabled !== false, staleTime: 30_000, retry: false });
}

// One team by id, archived ones too (an archived team keeps what it owns).
export function useTeamById(workspaceId: string, teamId: string | null | undefined) {
  const active = useTeams(workspaceId, { enabled: Boolean(teamId) });
  const found = active.data?.find((team) => team.id === teamId);
  const archived = useTeams(workspaceId, { archived: true, enabled: Boolean(teamId && active.data && !found) });
  return teamId ? found ?? archived.data?.find((team) => team.id === teamId) ?? null : null;
}

export function useTeamActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([utils.team.invalidate(), utils.permissions.mine.invalidate({ workspaceId })]);
  const channels = () => {
    void utils.channel.members.invalidate();
    void utils.channel.browse.invalidate({ workspaceId });
    void utils.conversation.list.invalidate({ workspaceId });
    void utils.conversation.get.invalidate();
    return refresh();
  };
  return {
    create: trpc.team.create.useMutation({ onSuccess: refresh }),
    update: trpc.team.update.useMutation({ onSuccess: refresh }),
    setArchived: trpc.team.setArchived.useMutation({ onSuccess: refresh }),
    addMembers: trpc.team.addMembers.useMutation({ onSuccess: channels }),
    removeMember: trpc.team.removeMember.useMutation({ onSuccess: channels }),
    setLead: trpc.team.setLead.useMutation({ onSuccess: refresh }),
    addToChannel: trpc.team.addToChannel.useMutation({ onSuccess: channels }),
    removeFromChannel: trpc.team.removeFromChannel.useMutation({ onSuccess: channels }),
  };
}
