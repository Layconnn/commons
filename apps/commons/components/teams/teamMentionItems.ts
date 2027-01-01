"use client";

import type { TeamMentionItem } from "@repo/validators/enterprise";

import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { peopleCount } from "@/lib/enterprise/team-handles";
import { trpc } from "@/lib/trpc/api-client";

// Teams to offer after "@" in a composer (H7 FR-10), next to people, in
// MentionTextarea (discussions, replies, messages, tasks) and MentionPicker
// (pages).
const NONE: TeamMentionItem[] = [];

export function useTeamMentionItems(workspaceId: string, query: string, enabled: boolean): TeamMentionItem[] {
  const guest = useViewerIsGuest();
  const teams = trpc.team.mentionable.useQuery({ workspaceId, query }, { enabled: enabled && !guest && Boolean(workspaceId), staleTime: 10_000, retry: false });
  return teams.data ?? NONE;
}

// "Team · 6 people" (F2.3).
export const teamMentionHint = (team: TeamMentionItem) => `Team · ${peopleCount(team.memberCount)}`;
