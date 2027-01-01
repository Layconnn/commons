"use client";

import { useParams } from "next/navigation";

import { TeamsDirectory } from "@/components/teams/TeamsDirectory";
import { PageIntro } from "@/components/ui/PageIntro";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

// The workspace's teams, from the sidebar (H7 FRD, F2, FR-13).
export default function TeamsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const workspace = useWorkspaceDetail(workspaceId);
  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro eyebrow={workspace.data?.name ?? "Workspace"} title="Teams" meta={<span>Mention a group, give it a channel and see what it owns.</span>} />
    <div className="mt-6"><TeamsDirectory workspaceId={workspaceId} /></div>
  </div>;
}
