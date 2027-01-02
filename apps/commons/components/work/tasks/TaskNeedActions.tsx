"use client";

import { Check } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { taskError, useTaskActions } from "@/hooks/useTask";

// "Needs you" actions on a task due today or overdue (work FRD, FR-11):
// **Done** closes it, and the item leaves Needs you in every tab
// (tasks.mine); **Open** is the card's own link.
export type TaskNeedActionsProps = { workspaceId: string; taskId: string; title: string };

export function TaskNeedActions({ workspaceId, taskId, title }: TaskNeedActionsProps) {
  const { update } = useTaskActions(workspaceId);
  const error = taskError(update.error, "That didn't work. Please try again.");
  return <>
    {error ? <p role="alert" className="mr-auto text-sm text-danger">{error}</p> : null}
    <Button variant="ghost" aria-label={`Mark task done: ${title}`} disabled={update.isPending} onClick={() => update.mutate({ workspaceId, taskId, status: "DONE" })} icon={<Check size={15} aria-hidden="true" />}>
      {update.isPending ? "Saving…" : "Done"}
    </Button>
  </>;
}
