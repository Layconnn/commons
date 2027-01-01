"use client";

import { useParams } from "next/navigation";

import { EndpointPage } from "@/components/integrations/webhooks/EndpointPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// One webhook endpoint and its delivery log (H7 FRD, F7.2, FR-47).
export default function WebhookEndpointRoute() {
  const { workspaceId, endpointId } = useParams<{ workspaceId: string; endpointId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="webhooks" description="Send signed events from this workspace to your own systems.">
    <EndpointPage workspaceId={workspaceId} endpointId={endpointId} />
  </OrganizationPage>;
}
