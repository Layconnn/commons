"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { PagesBrowser } from "@/components/pages/PagesBrowser";

// The pages browser (knowledge FRD, F2, F4, FR-10). useSearchParams needs a
// Suspense boundary.
export default function PagesRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<div className="py-8"><LoadingState label="Loading pages..." /></div>}>
    <PagesBrowser workspaceId={workspaceId} />
  </Suspense>;
}
