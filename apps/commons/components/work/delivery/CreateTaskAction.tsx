"use client";

import { Menu } from "@chakra-ui/react";
import { ListPlus } from "lucide-react";
import { useState } from "react";

import { TASK_TITLE_MAX } from "@repo/validators/task";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { TaskForm } from "@/components/work/tasks/TaskForm";
import { Button } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { markdownToPlain } from "@/lib/work/plain";
import { trpc } from "@/lib/trpc/api-client";

// "Create task" in a message's or comment's menu (work FRD, F7.3, FR-28): opens
// the task form with the text (first 200 characters, Markdown removed) as
// title and the message or comment as the source; for a comment, the
// decision is prefilled when its discussion produced exactly one that is not
// replaced. The server re-checks that the member can read the source and
// keeps its quote (up to 300).
export type CreateTaskActionProps = {
  workspaceId: string;
  source: { kind: "MESSAGE" | "COMMENT"; id: string };
  text: string;
  variant?: "menu" | "button";
  // A comment's discussion, for the decision it produced.
  discussionId?: string;
};

export function taskTitleFrom(text: string): string {
  return markdownToPlain(text, TASK_TITLE_MAX);
}

function TaskFormFor({ workspaceId, source, text, discussionId, open, onClose }: Omit<CreateTaskActionProps, "variant"> & { open: boolean; onClose: () => void }) {
  const context = trpc.discussion.context.useQuery({ workspaceId, discussionId: discussionId ?? "" }, { enabled: Boolean(discussionId), retry: false });
  const decisions = (context.data?.decisions ?? []).filter((decision) => decision.status !== "SUPERSEDED");
  // Wait briefly for the discussion's decision, so the form opens filled.
  if (open && discussionId && context.isLoading) return null;
  return <DialogLayer>
    <TaskForm
      workspaceId={workspaceId}
      open={open}
      onClose={onClose}
      defaults={{ title: taskTitleFrom(text), source, ...(decisions.length === 1 ? { decisionId: decisions[0]!.id } : {}) }}
    />
  </DialogLayer>;
}

export function CreateTaskAction({ workspaceId, source, text, variant = "menu", discussionId }: CreateTaskActionProps) {
  const [open, setOpen] = useState(false);
  // Mounted from the first open on, so the form's "Created" notice outlives the dialog.
  const [opened, setOpened] = useState(false);
  const show = () => { setOpened(true); setOpen(true); };
  const form = opened ? <TaskFormFor workspaceId={workspaceId} source={source} text={text} discussionId={discussionId} open={open} onClose={() => setOpen(false)} /> : null;
  if (variant === "menu") {
    return <>
      {/* The menu closes and returns focus to its button first; the form then opens and takes focus. */}
      <Menu.Item value="create-task" onSelect={() => window.setTimeout(show, 0)} unstyled className={`${menuItemClasses} cursor-pointer`}>
        <ListPlus size={15} aria-hidden="true" /> Create task
      </Menu.Item>
      {form}
    </>;
  }
  return <>
    <Button variant="secondary" onClick={show} icon={<ListPlus size={15} aria-hidden="true" />}>Create task</Button>
    {form}
  </>;
}
