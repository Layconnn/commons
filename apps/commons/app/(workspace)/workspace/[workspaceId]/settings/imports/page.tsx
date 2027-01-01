"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { ImportsPage } from "@/components/imports/ImportsPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Imports (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function ImportsSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="imports" description="Bring pages, databases and tasks in from Markdown, CSV and Notion.">
    <Suspense fallback={<LoadingState label="Loading Imports…" />}>
      <ImportsPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
