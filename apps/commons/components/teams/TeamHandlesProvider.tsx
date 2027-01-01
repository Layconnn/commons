"use client";

import { useParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";

import { NO_TEAM_HANDLES, TeamHandlesContext } from "@/components/common/team-handles-context";
import { useTeams } from "@/hooks/useTeams";

// Loads the current workspace's team handles once for every text on the page.
export function TeamHandlesProvider({ children }: { children: ReactNode }) {
  const { workspaceId = "" } = useParams<{ workspaceId?: string }>();
  const active = useTeams(workspaceId);
  const archived = useTeams(workspaceId, { archived: true, enabled: Boolean(active.data) });
  const handles = useMemo(() => active.data
    ? { active: new Set(active.data.map((team) => team.handle)), archived: new Set((archived.data ?? []).map((team) => team.handle)) }
    : NO_TEAM_HANDLES, [active.data, archived.data]);
  return <TeamHandlesContext.Provider value={handles}>{children}</TeamHandlesContext.Provider>;
}
