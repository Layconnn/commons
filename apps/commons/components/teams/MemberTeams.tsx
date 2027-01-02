"use client";

import Link from "next/link";

import { useTeams } from "@/hooks/useTeams";
import { trpc } from "@/lib/trpc/api-client";

// A member's teams in their row on the Members page (H7 FR-13), on one line. Every row shares
// the two queries.
export function MemberTeams({ workspaceId, userId }: {
  workspaceId: string;
  userId: string;
}) {
  const teams = useTeams(workspaceId);
  const memberships = trpc.team.memberships.useQuery({ workspaceId }, { enabled: Boolean(teams.data?.length), staleTime: 30_000, retry: false });
  const places = new Map((memberships.data ?? []).filter((row) => row.userId === userId).map((row) => [row.teamId, row.isLead]));
  const mine = (teams.data ?? []).filter((team) => places.has(team.id));
  if (!mine.length) return null;
  return <ul aria-label="Teams" className="m-0 inline list-none p-0">
    {mine.map((team) => <li key={team.id} className="mr-1.5 inline">
      <Link href={`/workspace/${workspaceId}/teams/${team.handle}`} title={team.name}
        className="text-text-secondary underline-offset-4 hover:text-text-primary hover:underline">
        @{team.handle}{places.get(team.id) ? <span className="ml-1">· Lead</span> : null}
      </Link>
    </li>)}
  </ul>;
}
