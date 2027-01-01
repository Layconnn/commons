"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { AskPage } from "@/components/intelligence/ask/AskPage";

// Ask the workspace (H6 FRD, F4, FR-25 to FR-31): ?q= fills the question and
// ?scope=decision:<id> (or page:, channel:) the scope; useSearchParams needs
// a Suspense boundary.
export default function AskRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<div className="py-8"><LoadingState label="Loading Ask…" /></div>}>
    <AskPage workspaceId={workspaceId} />
  </Suspense>;
}
