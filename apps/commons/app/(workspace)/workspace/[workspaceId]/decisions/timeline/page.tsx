"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { Timeline } from "@/components/decision-insights/Timeline";

// Decisions → Timeline (signature depth FRD, F11). Filters live in the
// address, so useSearchParams needs a Suspense boundary.
export default function DecisionTimelinePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<div className="py-8"><LoadingState label="Loading the timeline..." /></div>}>
    <Timeline workspaceId={workspaceId} />
  </Suspense>;
}
