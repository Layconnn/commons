"use client";

import Link from "next/link";
import { useState } from "react";

import type { RowAction } from "@/components/ui/RowMenu";
import type { ActionItem } from "@repo/validators/meeting";
import { DataTable } from "@/components/ui/DataTable";
import { DueWords } from "@/components/work/DueWords";
import { dueText } from "@/components/work/tasks/DueDateMenu";
import { localToday } from "@/lib/pages/meeting";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { actionItemHref, actionItemName, type ActionItemTarget, type useActionItemMenu } from "./ActionItemActions";
import { meetingError, useTaskDone } from "./useMeeting";

// Action items as a table (knowledge FRD, F14; FR-67 to FR-69): My action
// items, a decision's Follow-ups and the meeting panel, one line an item, with a Done box that
// ticks the to-do in its page for everyone.

export type ActionItemEntry = Omit<ActionItem, "dueOn" | "checkedAt"> & { dueOn: Date | string | null; checkedAt: Date | string | null };

export function ownerLabel(item: Pick<ActionItemEntry, "assignee">): string {
  if (!item.assignee) return "No owner";
  return item.assignee.member ? item.assignee.label : "Former owner";
}

const target = (item: ActionItemEntry): ActionItemTarget => ({
  id: item.id, workspaceId: item.workspaceId, pageId: item.pageId, blockId: item.blockId, text: item.text, checked: item.checked,
  canTick: item.can.tick, task: item.task, decision: item.decision, privatePage: item.privatePage ?? false,
});

export function ActionItemTable({ label, items, menu, hideHeader, workspaceNames, showOwner = false, more, today = localToday() }: {
  label: string;
  items: ActionItemEntry[];
  menu: ReturnType<typeof useActionItemMenu>;
  hideHeader?: boolean;
  /** Given when the items come from several workspaces. */
  workspaceNames?: Map<string, string>;
  showOwner?: boolean;
  /** Actions only this list has. */
  more?: (item: ActionItemEntry) => RowAction[];
  today?: Date;
}) {
  const done = useTaskDone();
  // The box follows the click at once; the server's answer settles it.
  const [optimistic, setOptimistic] = useState<{ id: string; checked: boolean } | null>(null);
  const error = meetingError(done.error, "That didn't work. Please try again.");

  return <DataTable
    label={label}
    rows={items}
    rowKey={(item) => item.id}
    rowName={actionItemName}
    hideHeader={hideHeader}
    button={(item) => menu.openItem(target(item))}
    actions={(item) => [...(more?.(item) ?? []), ...menu.actions(target(item))]}
    columns={[
      {
        key: "item", header: "Action item",
        cell: (item) => {
          const checked = optimistic?.id === item.id ? optimistic.checked : item.checked;
          return <span className="flex min-w-0 items-center gap-3">
            <input
              type="checkbox"
              checked={checked}
              disabled={!item.can.tick || done.isPending}
              onChange={(event) => {
                const next = event.target.checked;
                setOptimistic({ id: item.id, checked: next });
                done.mutate({ taskId: item.id, done: next }, { onSettled: () => setOptimistic(null) });
              }}
              aria-label={`Done: ${actionItemName(item)}`}
              title={item.can.tick ? undefined : "Only its owner and the page's editors can tick it."}
              className="size-[1.125rem] shrink-0 cursor-pointer accent-[var(--color-brand-link)] disabled:cursor-not-allowed"
            />
            <span className={`min-w-0 truncate ${item.checked ? "text-text-muted line-through" : "font-semibold"}`}>{actionItemName(item)}</span>
          </span>;
        },
      },
      { key: "owner", header: "Owner", width: "w-36", from: showOwner ? "lg" : "details", cell: ownerLabel },
      ...(workspaceNames ? [{ key: "workspace", header: "Workspace", width: "w-36", from: "xl" as const, cell: (item: ActionItemEntry) => workspaceNames.get(item.workspaceId) ?? "" }] : []),
      {
        key: "page", header: "Page", width: "w-44", from: showOwner ? "xl" : "lg",
        cell: (item) => <Link href={actionItemHref(item)} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{pageTitleOrUntitled(item.pageTitle)}</Link>,
      },
      {
        key: "task", header: "Task", width: "w-24", from: "md", detail: (item) => item.task?.key ?? "Not converted",
        cell: (item) => item.task
          ? <Link href={`/workspace/${item.workspaceId}/tasks/${encodeURIComponent(item.task.key)}`} className="tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"><span className="sr-only">Task </span>{item.task.key}</Link>
          : <span className="text-text-muted">None</span>,
      },
      { key: "due", header: "Due date", width: "w-28", from: "sm", detail: (item) => dueText(item.dueOn, today), cell: (item) => <DueWords due={item.dueOn} open={!item.checked} today={today} /> },
      { key: "decision", header: "Follow-up for", from: "details", cell: (item) => item.decision?.question ?? "No decision" },
    ]}
    footer={error ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
  />;
}
