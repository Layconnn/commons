"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { WebhooksPage } from "@/components/integrations/webhooks/WebhooksPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Webhooks (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function WebhooksSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="webhooks" description="Send signed events from this workspace to your own systems.">
    <Suspense fallback={<LoadingState label="Loading Webhooks…" />}>
      <WebhooksPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
