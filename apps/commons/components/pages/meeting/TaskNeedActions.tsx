"use client";

import { Check } from "lucide-react";

import { Button } from "@/components/ui/Button";

import { meetingError, useTaskDone } from "./useMeeting";

// "Needs you" actions on an action item (knowledge FRD, FR-69): Done ticks the
// to-do in the page for every open copy, and the item leaves Needs you in
// every tab (page.tasks).
export type TaskNeedActionsProps = { taskId: string; title: string };

export function TaskNeedActions({ taskId, title }: TaskNeedActionsProps) {
  const done = useTaskDone();
  const error = meetingError(done.error, "That didn't work. Please try again.");
  return <>
    {error ? <p role="alert" className="mr-auto text-sm text-danger">{error}</p> : null}
    <Button variant="ghost" aria-label={`Mark action item done: ${title}`} disabled={done.isPending} onClick={() => done.mutate({ taskId, done: true })} icon={<Check size={15} aria-hidden="true" />}>
      {done.isPending ? "Saving…" : "Done"}
    </Button>
  </>;
}
