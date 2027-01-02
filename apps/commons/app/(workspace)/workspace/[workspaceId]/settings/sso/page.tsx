"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { DomainsAndSso } from "@/components/sso/DomainsAndSso";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Domains and SSO (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function SsoSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="sso" description="Verify your domains and sign in with your identity provider.">
    <Suspense fallback={<LoadingState label="Loading Domains and SSO…" />}>
      <DomainsAndSso workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
