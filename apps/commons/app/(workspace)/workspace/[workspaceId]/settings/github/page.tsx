"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { GitHubSettings } from "@/components/work/github/GitHubSettings";

// Workspace settings, GitHub (work FRD, F12, FR-47 to FR-49).
export default function GitHubSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<LoadingState label="Loading GitHub settings…" />}>
    <GitHubSettings workspaceId={workspaceId} />
  </Suspense>;
}
