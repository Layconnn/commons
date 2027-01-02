"use client";

import { UsersRound } from "lucide-react";
import Link from "next/link";

import { useTeamById } from "@/hooks/useTeams";

// The owning team as a small chip linking to its page (H7 FR-12). Renders
// nothing without a team, or for someone who cannot see teams.
export function TeamChip({ workspaceId, teamId, className = "" }: {
  workspaceId: string;
  teamId: string | null | undefined;
  className?: string;
}) {
  const team = useTeamById(workspaceId, teamId);
  if (!team) return null;
  return <Link href={`/workspace/${workspaceId}/teams/${team.handle}`} title={team.name}
    className={`inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-sm bg-surface-active px-2 py-0.5 text-xs font-medium text-text-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-text-primary ${className}`}>
    <UsersRound size={12} aria-hidden="true" className="shrink-0" />
    <span className="sr-only">Team </span><span className="truncate">@{team.handle}</span>{team.archived ? <span className="font-normal"> (archived)</span> : null}
  </Link>;
}
