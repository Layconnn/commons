"use client";

import { useEffect, useRef, useState } from "react";

import type { TaskDetail } from "@repo/validators/task";
import { trpc } from "@/lib/trpc/api-client";

// Saving a task's title or description in place (work FRD, F3.1, FR-14).
// The save sends the version the editor started from (expectedUpdatedAt), so
// a teammate's concurrent edit is never overwritten silently: the server
// refuses and the draft stays for the member to compare. This tab refreshes
// the task and its history at once; other tabs follow task.changed.

export type SaveState = "idle" | "saving" | "saved" | "error";

export const SAVE_LABELS: Record<SaveState, string> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Not saved",
};

export function useTaskEdit(workspaceId: string, task: Pick<TaskDetail, "id" | "updatedAt">) {
  const utils = trpc.useUtils();
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const update = trpc.task.update.useMutation({
    onSettled: () => Promise.allSettled([
      utils.task.get.invalidate({ workspaceId }),
      utils.task.history.invalidate({ workspaceId, taskId: task.id }),
    ]),
  });

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const save = async (changes: { title?: string; description?: string }) => {
    window.clearTimeout(timer.current);
    setState("saving");
    setError(null);
    try {
      await update.mutateAsync({ workspaceId, taskId: task.id, expectedUpdatedAt: new Date(task.updatedAt), ...changes });
      setState("saved");
      timer.current = window.setTimeout(() => setState("idle"), 2_500);
      return true;
    } catch (cause) {
      setState("error");
      setError(cause instanceof Error && cause.message ? cause.message : "Could not save. Try again.");
      return false;
    }
  };

  const reset = () => {
    setState("idle");
    setError(null);
  };

  return { save, state, error, reset, saving: update.isPending };
}
