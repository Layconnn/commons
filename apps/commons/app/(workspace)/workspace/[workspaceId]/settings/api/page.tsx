"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { WorkspaceApi } from "@/components/integrations/WorkspaceApi";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// API (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function ApiSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="api" description="Workspace tokens, and members' personal tokens that reach this workspace.">
    <Suspense fallback={<LoadingState label="Loading API…" />}>
      <WorkspaceApi workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
