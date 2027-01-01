"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { GuestsPage } from "@/components/guests/GuestsPage";
import { OrganizationPage } from "@/components/organization/OrganizationPage";

// Guests (H7 FRD, F1). Filters and dialogs may live in the address, so the
// body sits in a Suspense boundary.
export default function GuestsSettingsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="guests" description="People from outside who see only what is shared with them.">
    <Suspense fallback={<LoadingState label="Loading Guests…" />}>
      <GuestsPage workspaceId={workspaceId} />
    </Suspense>
  </OrganizationPage>;
}
