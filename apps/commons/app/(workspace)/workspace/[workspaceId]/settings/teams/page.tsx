"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { TeamsDirectory } from "@/components/teams/TeamsDirectory";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Teams (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function TeamsSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="teams" description="Groups of members with a handle to mention, channels to share and decisions to own.">
    <Suspense fallback={<LoadingState label="Loading Teams…" />}>
      <TeamsDirectory workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
