"use client";

import { useParams } from "next/navigation";

import { ProjectPage } from "@/components/work/projects/ProjectPage";

// A project's page (work FRD, F8.2, FR-31 to FR-34).
export default function ProjectRoute() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  return <ProjectPage workspaceId={workspaceId} projectId={projectId} />;
}
