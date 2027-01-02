"use client";

import { useParams } from "next/navigation";

import { TasksPage } from "@/components/work/TasksPage";

// The Tasks page (work FRD, F2, FR-5 to FR-7).
export default function TasksRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <TasksPage workspaceId={workspaceId} />;
}
