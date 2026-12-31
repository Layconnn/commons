"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { ProjectsPage } from "@/components/work/projects/ProjectsPage";

// The Projects page (work FRD, F8, FR-29, FR-30). useSearchParams needs a
// Suspense boundary.
export default function ProjectsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Suspense fallback={<div className="py-8"><LoadingState label="Loading projects…" /></div>}>
    <ProjectsPage workspaceId={workspaceId} />
  </Suspense>;
}
