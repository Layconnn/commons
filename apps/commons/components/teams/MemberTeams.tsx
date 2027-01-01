"use client";

import Link from "next/link";

import { useTeams } from "@/hooks/useTeams";
import { trpc } from "@/lib/trpc/api-client";

// A member's teams as chips on the Members page (H7 FR-13). Every row shares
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
  return <ul aria-label="Teams" className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
    {mine.map((team) => <li key={team.id} className="min-w-0">
      <Link href={`/workspace/${workspaceId}/teams/${team.handle}`} title={team.name}
        className="inline-flex min-h-6 max-w-full items-center rounded-sm bg-surface-active px-2 text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary">
        <span className="truncate">@{team.handle}</span>{places.get(team.id) ? <span className="ml-1 shrink-0">· Lead</span> : null}
      </Link>
    </li>)}
  </ul>;
}
