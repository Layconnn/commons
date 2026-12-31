"use client";

import { FileText, ListTodo } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { MyTaskItem, MyTasksGroup, TaskStatusValue } from "@repo/validators/task";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { meetingError, useTaskDone } from "@/components/pages/meeting/useMeeting";
import { DueChip } from "@/components/pages/meeting/ActionItemRow";
import { StatusPill } from "@/components/ui/Canopy";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { taskError, useMyTasks, useTaskActions } from "@/hooks/useTask";
import { trpc } from "@/lib/trpc/api-client";
import { localToday } from "@/lib/pages/meeting";
import { CHIP_COPY, EMPTY_COPY, PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { MY_TASKS_GROUP_LABELS } from "@/lib/work/task-order";

import { PriorityIcon, StatusIcon } from "./TaskIcons";
import { taskHref } from "./TaskRow";

// My tasks (work FRD, F2.3, FR-8): open tasks assigned to me in every
// workspace, with my unconverted open action items (badge "Action item"),
// grouped Overdue, Today, This week, Later, No date in my zone, or as a
// board by status with action items in their own column. Done closes a task
// (status Done) or ticks an action item in its page for everyone. Live:
// tasks.mine and page.tasks (personal) refresh it in every tab.

type Layout = "list" | "board";
type Item = MyTaskItem;

const BOARD_COLUMNS: { status: TaskStatusValue; label: string }[] = (["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW"] as const).map((status) => ({ status, label: STATUS_LABELS[status] }));

const itemKey = (item: Item) => (item.kind === "task" ? `task-${item.task.id}` : `ai-${item.actionItem.id}`);

function TaskDoneBox({ item }: { item: Extract<Item, { kind: "task" }> }) {
  const { update } = useTaskActions(item.workspace.id);
  const [checked, setChecked] = useState(false);
  const error = taskError(update.error, "That didn't save. Please try again.");
  return <>
    <input
      type="checkbox"
      checked={checked}
      disabled={update.isPending}
      onChange={(event) => {
        setChecked(event.target.checked);
        update.mutate({ workspaceId: item.workspace.id, taskId: item.task.id, status: event.target.checked ? "DONE" : "TODO" }, { onError: () => setChecked(false) });
      }}
      aria-label={`Done: ${item.task.key} ${item.task.title}`}
      className="mt-1 size-[1.125rem] shrink-0 cursor-pointer accent-[var(--color-brand-link)]"
    />
    {error ? <p role="alert" className="sr-only">{error}</p> : null}
  </>;
}

function ActionDoneBox({ item }: { item: Extract<Item, { kind: "actionItem" }> }) {
  const done = useTaskDone();
  const utils = trpc.useUtils();
  const [checked, setChecked] = useState(false);
  const error = meetingError(done.error, "That didn't save. Please try again.");
  return <>
    <input
      type="checkbox"
      checked={checked}
      disabled={done.isPending}
      onChange={(event) => {
        setChecked(event.target.checked);
        done.mutate({ taskId: item.actionItem.id, done: event.target.checked }, { onSuccess: () => void utils.task.mine.invalidate(), onError: () => setChecked(false) });
      }}
      aria-label={`Done: ${item.actionItem.text || "Action item"}`}
      className="mt-1 size-[1.125rem] shrink-0 cursor-pointer accent-[var(--color-brand-link)]"
    />
    {error ? <p role="alert" className="sr-only">{error}</p> : null}
  </>;
}

function MyTaskRow({ item, showWorkspace, today }: { item: Item; showWorkspace: boolean; today: Date }) {
  if (item.kind === "task") {
    const { task } = item;
    return <div className="flex min-w-0 items-start gap-3">
      <TaskDoneBox item={item} />
      <div className="min-w-0 flex-1">
        <Link href={taskHref(task)} className="block min-w-0 text-sm leading-6 text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
          <span className="mr-2 font-mono text-xs text-text-muted">{task.key}</span><span className="wrap-anywhere">{task.title}</span>
        </Link>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-text-secondary">
          <span className="inline-flex items-center gap-1"><StatusIcon status={task.status} size={13} />{STATUS_LABELS[task.status]}</span>
          {task.priority !== "NONE" ? <span className="inline-flex items-center gap-1"><PriorityIcon priority={task.priority} size={13} />{PRIORITY_LABELS[task.priority]}</span> : null}
          <DueChip due={task.dueOn} today={today} />
          {task.decision ? <span className="truncate">Serves {task.decision.number ? `D${task.decision.number}` : "a decision"}</span> : null}
          {showWorkspace ? <span className="text-text-muted">{item.workspace.name}</span> : null}
        </div>
      </div>
    </div>;
  }
  const { actionItem } = item;
  return <div className="flex min-w-0 items-start gap-3">
    <ActionDoneBox item={item} />
    <div className="min-w-0 flex-1">
      <p className="m-0 wrap-anywhere text-sm leading-6 text-text-primary">{actionItem.text || "Untitled action item"}</p>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
        <StatusPill tone="neutral" className="!px-1.5 !py-px text-[0.6875rem]">{CHIP_COPY.actionItem}</StatusPill>
        <DueChip due={actionItem.dueOn} today={today} />
        <Link href={`/workspace/${item.workspace.id}/pages/${actionItem.pageId}#b-${actionItem.blockId}`} className="inline-flex min-h-6 min-w-0 items-center gap-1 font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
          <FileText size={12} aria-hidden="true" /><span className="truncate">{actionItem.pageTitle}</span>
        </Link>
        {showWorkspace ? <span className="text-text-muted">{item.workspace.name}</span> : null}
      </div>
    </div>
  </div>;
}

export function MyTasks() {
  const [layout, setLayout] = useState<Layout>("list");
  const mine = useMyTasks();
  const today = localToday();
  const groups = mine.data?.groups ?? [];
  const items = groups.flatMap((group) => group.items);
  const showWorkspace = new Set(items.map((item) => item.workspace.id)).size > 1;
  const count = items.length;

  const list = (id: string, title: string, rows: Item[]) => <section key={id} aria-labelledby={id} className="min-w-0">
    <h2 id={id} className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{title} · {rows.length}</h2>
    <ul aria-label={title} className="canopy-rise m-0 list-none overflow-hidden rounded-2xl border border-border-subtle bg-surface p-0 shadow-card">
      {rows.map((item) => <li key={itemKey(item)} className="canopy-row border-t border-border-subtle px-4 py-3.5 first:border-t-0 sm:px-5">
        <MyTaskRow item={item} showWorkspace={showWorkspace} today={today} />
      </li>)}
    </ul>
  </section>;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <header className="canopy-rise border-b border-border-subtle pb-5">
      <p className="type-canopy-label m-0 text-xs tracking-[0.06em]">Just for you</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="type-canopy-title text-[2.35rem] sm:text-[2.875rem]">My tasks</h1>
        <SegmentedControl<Layout> label="View" value={layout} onChange={setLayout} options={[{ value: "list", label: "List", count }, { value: "board", label: "Board" }]} />
      </div>
      <p className="mt-3 max-w-[64ch] text-[0.8125rem] leading-6 text-text-muted">Open tasks assigned to you in every workspace, with your action items from pages you can read. Ticking one here closes it for everyone.</p>
    </header>
    <div className="mt-6 space-y-8">
      {mine.isLoading ? <LoadingState label="Loading your tasks…" /> : null}
      {mine.error && !mine.data ? <ErrorState title="Could not load your tasks" description={taskError(mine.error, "Please try again in a moment.") ?? undefined} onRetry={() => void mine.refetch()} retrying={mine.isFetching} /> : null}
      {mine.data && !count ? <div className="rounded-2xl border border-dashed border-border px-6 py-9">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><ListTodo size={18} /></span>
        <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">All clear</h2>
        <p className="mt-1 text-sm leading-6 text-text-secondary">{EMPTY_COPY.myTasks}</p>
      </div> : null}
      {count && layout === "list" ? groups.map((group) => list(`my-tasks-${group.group}`, MY_TASKS_GROUP_LABELS[group.group as MyTasksGroup], group.items)) : null}
      {count && layout === "board" ? <div role="region" aria-label="My tasks board" tabIndex={0} className="-mx-1 overflow-x-auto px-1 pb-2 focus-visible:outline-2 focus-visible:outline-focus-ring">
        <div className="flex min-w-0 gap-4">
          {[...BOARD_COLUMNS.map((column) => ({ id: column.status, title: column.label, rows: items.filter((item) => item.kind === "task" && item.task.status === column.status) })),
            { id: "actionItems", title: "Action items", rows: items.filter((item) => item.kind === "actionItem") }].map((column) => <div key={column.id} className="w-[min(20rem,85vw)] shrink-0">
            {list(`my-tasks-board-${column.id}`, column.title, column.rows)}
          </div>)}
        </div>
      </div> : null}
    </div>
  </div>;
}
