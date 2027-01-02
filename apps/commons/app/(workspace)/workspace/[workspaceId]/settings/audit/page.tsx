"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { AuditLogPage } from "@/components/audit/AuditLogPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Audit log (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function AuditSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="audit" description="Everything that changed in this workspace, and who changed it.">
    <Suspense fallback={<LoadingState label="Loading Audit log…" />}>
      <AuditLogPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
