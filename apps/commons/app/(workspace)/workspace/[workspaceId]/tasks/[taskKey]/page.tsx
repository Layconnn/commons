"use client";

import { useParams } from "next/navigation";

import { TaskView } from "@/components/work/TaskView";

// A task by key ("COM-42", aliases too) or by id (work FRD, F3, FR-14).
export default function TaskRoute() {
  const { workspaceId, taskKey } = useParams<{ workspaceId: string; taskKey: string }>();
  return <TaskView workspaceId={workspaceId} taskRef={taskKey} />;
}
