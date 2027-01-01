"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { PermissionsPage } from "@/components/permissions/PermissionsPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Permissions (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function PermissionsSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="permissions" description="Who can do what in this workspace, by role and by grant.">
    <Suspense fallback={<LoadingState label="Loading Permissions…" />}>
      <PermissionsPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
