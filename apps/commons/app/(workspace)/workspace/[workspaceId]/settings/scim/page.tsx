"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { ScimSettings } from "@/components/sso/ScimSettings";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// SCIM (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function ScimSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="scim" description="Let your identity provider add, update and remove members.">
    <Suspense fallback={<LoadingState label="Loading SCIM…" />}>
      <ScimSettings workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
