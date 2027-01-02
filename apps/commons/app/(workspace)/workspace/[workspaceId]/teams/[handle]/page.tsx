"use client";

import { useParams } from "next/navigation";

import { TeamPage } from "@/components/teams/TeamPage";

// A team by handle (H7 FRD, F2.2, FR-13).
export default function TeamRoute() {
  const { workspaceId, handle } = useParams<{ workspaceId: string; handle: string }>();
  return <TeamPage workspaceId={workspaceId} handle={handle} />;
}
