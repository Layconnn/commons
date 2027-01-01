"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { AutomationsPage } from "@/components/work/automations/AutomationsPage";

// Automations (work FRD, F15, FR-61 to FR-69). The chosen rule lives in
// ?rule=<id>; useSearchParams needs a Suspense boundary.
export default function AutomationsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<div className="py-8"><LoadingState label="Loading rules…" /></div>}>
    <AutomationsPage workspaceId={workspaceId} />
  </Suspense>;
}
