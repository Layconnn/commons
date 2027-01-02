"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { DataPage } from "@/components/data/DataPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Data (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function DataSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="data" description="How long messages and audit events are kept, and a full export.">
    <Suspense fallback={<LoadingState label="Loading Data…" />}>
      <DataPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
