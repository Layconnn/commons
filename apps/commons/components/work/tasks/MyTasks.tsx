"use client";

import Link from "next/link";
import { useState } from "react";

import type { MyTaskItem, MyTasksGroup, TaskStatusValue } from "@repo/validators/task";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { meetingError, useTaskDone } from "@/components/pages/meeting/useMeeting";
import { actionItemHref, actionItemName, useActionItemMenu, type ActionItemTarget } from "@/components/pages/meeting/ActionItemActions";
import { DataTable } from "@/components/ui/DataTable";
import { RowMenu } from "@/components/ui/RowMenu";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { DueWords } from "@/components/work/DueWords";
import { taskError, useMyTasks, useTaskActions } from "@/hooks/useTask";
import { trpc } from "@/lib/trpc/api-client";
import { localToday } from "@/lib/pages/meeting";
import { CHIP_COPY, EMPTY_COPY, PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { MY_TASKS_GROUP_LABELS } from "@/lib/work/task-order";

import { dueText } from "./DueDateMenu";
import { taskName, useTaskMenu } from "./TaskActions";
import { StatusIcon } from "./TaskIcons";
import { TaskTitle } from "./TaskTable";

// My tasks (work FRD, F2.3, FR-8): open tasks assigned to me in every
// workspace, with my unconverted open action items (badge "Action item"),
// grouped Overdue, Today, This week, Later, No date in my zone, or as a
// board by status with action items in their own column, each with the same
// menu of actions. Done closes a task
// (status Done) or ticks an action item in its page for everyone. Live:
// tasks.mine and page.tasks (personal) refresh it in every tab.

type Layout = "list" | "board";
type Item = MyTaskItem;

const BOARD_COLUMNS: { status: TaskStatusValue; label: string }[] = (["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW"] as const).map((status) => ({ status, label: STATUS_LABELS[status] }));

const itemKey = (item: Item) => (item.kind === "task" ? `task-${item.task.id}` : `ai-${item.actionItem.id}`);

const boxClasses = "size-[1.125rem] shrink-0 cursor-pointer accent-[var(--color-brand-link)]";
const FAILED = "That didn't save. Please try again.";
type OnError = (message: string | null) => void;

function TaskDoneBox({ item, onError }: { item: Extract<Item, { kind: "task" }>; onError: OnError }) {
  const { update } = useTaskActions(item.workspace.id);
  const [checked, setChecked] = useState(false);
  return <input
    type="checkbox"
    checked={checked}
    disabled={update.isPending}
    onChange={(event) => {
      onError(null);
      setChecked(event.target.checked);
      update.mutate({ workspaceId: item.workspace.id, taskId: item.task.id, status: event.target.checked ? "DONE" : "TODO" }, { onError: (error) => { setChecked(false); onError(taskError(error, FAILED)); } });
    }}
    aria-label={`Done: ${item.task.key} ${item.task.title}`}
    className={boxClasses}
  />;
}

function ActionDoneBox({ item, onError }: { item: Extract<Item, { kind: "actionItem" }>; onError: OnError }) {
  const done = useTaskDone();
  const utils = trpc.useUtils();
  const [checked, setChecked] = useState(false);
  return <input
    type="checkbox"
    checked={checked}
    disabled={done.isPending}
    onChange={(event) => {
      onError(null);
      setChecked(event.target.checked);
      done.mutate({ taskId: item.actionItem.id, done: event.target.checked }, { onSuccess: () => void utils.task.mine.invalidate(), onError: (error) => { setChecked(false); onError(meetingError(error, FAILED)); } });
    }}
    aria-label={`Done: ${item.actionItem.text || "Action item"}`}
    className={boxClasses}
  />;
}

const actionTarget = (item: Extract<Item, { kind: "actionItem" }>): ActionItemTarget => ({
  id: item.actionItem.id, workspaceId: item.workspace.id, pageId: item.actionItem.pageId, blockId: item.actionItem.blockId, text: item.actionItem.text, checked: false, canTick: true,
});
const nameOf = (item: Item) => (item.kind === "task" ? taskName(item.task) : actionItemName(item.actionItem));
const dueOf = (item: Item) => (item.kind === "task" ? item.task.dueOn : item.actionItem.dueOn);

function DoneAndTitle({ item, onError }: { item: Item; onError: OnError }) {
  return item.kind === "task"
    ? <TaskTitle task={item.task} before={<TaskDoneBox item={item} onError={onError} />} />
    : <span className="flex min-w-0 items-center gap-2"><ActionDoneBox item={item} onError={onError} /><span className="min-w-0 truncate font-semibold">{actionItemName(item.actionItem)}</span></span>;
}

function Kind({ item }: { item: Item }) {
  return item.kind === "task"
    ? <span className="flex min-w-0 items-center gap-1.5"><StatusIcon status={item.task.status} size={14} /><span className="truncate">{STATUS_LABELS[item.task.status]}</span></span>
    : <>{CHIP_COPY.actionItem}</>;
}

function From({ item }: { item: Item }) {
  if (item.kind === "actionItem") return <Link href={actionItemHref(actionTarget(item))} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{item.actionItem.pageTitle}</Link>;
  const { project, decision } = item.task;
  return <>{project ? `${project.icon ? `${project.icon} ` : ""}${project.name}` : decision ? `Decision ${decision.number ? `D${decision.number}` : decision.question}` : "None"}</>;
}

export function MyTasks() {
  const [layout, setLayout] = useState<Layout>("list");
  const mine = useMyTasks();
  const tasks = useTaskMenu();
  const actionItems = useActionItemMenu();
  const [error, setError] = useState<string | null>(null);
  const today = localToday();
  const groups = mine.data?.groups ?? [];
  const items = groups.flatMap((group) => group.items);
  const showWorkspace = new Set(items.map((item) => item.workspace.id)).size > 1;
  const count = items.length;

  const actionsOf = (item: Item) => (item.kind === "task" ? tasks.actions(item.task) : actionItems.actions(actionTarget(item)));

  const list = (id: string, title: string, rows: Item[], hideHeader: boolean) => <section key={id} aria-labelledby={id} className="min-w-0">
    <h2 id={id} className="type-card-title m-0 mb-2">{title} · {rows.length}</h2>
    <DataTable
      label={title}
      rows={rows}
      rowKey={itemKey}
      rowName={nameOf}
      hideHeader={hideHeader}
      button={(item) => (item.kind === "task" ? tasks.openTask(item.task) : actionItems.openItem(actionTarget(item)))}
      actions={actionsOf}
      columns={[
        { key: "task", header: "Task", cell: (item) => <DoneAndTitle item={item} onError={setError} /> },
        { key: "due", header: "Due date", width: "w-28", from: "sm", detail: (item) => dueText(dueOf(item), today), cell: (item) => <DueWords due={dueOf(item)} today={today} /> },
        { key: "status", header: "Status", width: "w-32", from: "lg", cell: (item) => <Kind item={item} /> },
        { key: "priority", header: "Priority", width: "w-28", from: "lg", cell: (item) => item.kind === "task" ? PRIORITY_LABELS[item.task.priority] : <span className="text-text-muted">None</span> },
        ...(showWorkspace ? [{ key: "workspace", header: "Workspace", width: "w-36", from: "xl" as const, cell: (item: Item) => item.workspace.name }] : []),
        { key: "from", header: "From", width: "w-40", from: showWorkspace ? "details" : "xl", cell: (item) => <From item={item} /> },
      ]}
    />
  </section>;

  const column = (id: string, title: string, rows: Item[]) => <section key={id} aria-labelledby={id} className="min-w-0">
    <h2 id={id} className="type-card-title m-0 mb-2">{title} · {rows.length}</h2>
    <ul aria-label={title} className="m-0 list-none space-y-2 p-0">
      {rows.map((item) => <li key={itemKey(item)} className="min-w-0 rounded-sm border border-border bg-surface py-1.5 pl-3 pr-1.5">
        <div className="flex min-w-0 items-center gap-1">
          <div className="min-w-0 flex-1"><DoneAndTitle item={item} onError={setError} /></div>
          <RowMenu name={nameOf(item)} actions={[item.kind === "task" ? tasks.openTask(item.task) : actionItems.openItem(actionTarget(item)), ...actionsOf(item)]} />
        </div>
        <p className="m-0 truncate pb-1 text-sm text-text-secondary"><DueWords due={dueOf(item)} today={today} />{showWorkspace ? ` · ${item.workspace.name}` : null}</p>
      </li>)}
    </ul>
  </section>;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <header className="canopy-rise border-b border-border pb-7">
      <p className="type-canopy-label m-0">Just for you</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="type-canopy-title text-[2.125rem] sm:text-[2.875rem]">My tasks</h1>
        <SegmentedControl<Layout> label="View" value={layout} onChange={setLayout} options={[{ value: "list", label: "List", count }, { value: "board", label: "Board" }]} />
      </div>
      <p className="m-0 mt-4 max-w-[64ch] text-text-secondary">Open tasks assigned to you in every workspace, with your action items from pages you can read. Ticking one here closes it for everyone.</p>
    </header>
    <div className="mt-6 space-y-8">
      {error ? <p role="alert" className="m-0 border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      {mine.isLoading ? <LoadingState label="Loading your tasks…" /> : null}
      {mine.error && !mine.data ? <ErrorState title="Could not load your tasks" description={taskError(mine.error, "Please try again in a moment.") ?? undefined} onRetry={() => void mine.refetch()} retrying={mine.isFetching} /> : null}
      {mine.data && !count ? <div className="border-y border-border py-10">
        <h2 className="type-section-title m-0">All clear</h2>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">{EMPTY_COPY.myTasks}</p>
      </div> : null}
      {count && layout === "list" ? groups.map((group, index) => list(`my-tasks-${group.group}`, MY_TASKS_GROUP_LABELS[group.group as MyTasksGroup], group.items, index > 0)) : null}
      {count && layout === "board" ? <div role="region" aria-label="My tasks board" tabIndex={0} className="-mx-1 overflow-x-auto px-1 pb-2 focus-visible:outline-2 focus-visible:outline-focus-ring">
        <div className="flex min-w-0 gap-4">
          {[...BOARD_COLUMNS.map((column) => ({ id: column.status, title: column.label, rows: items.filter((item) => item.kind === "task" && item.task.status === column.status) })),
            { id: "actionItems", title: "Action items", rows: items.filter((item) => item.kind === "actionItem") }].map((entry) => <div key={entry.id} className="w-[min(20rem,85vw)] shrink-0">
            {column(`my-tasks-board-${entry.id}`, entry.title, entry.rows)}
          </div>)}
        </div>
      </div> : null}
      {tasks.dialogs}
      {actionItems.dialogs}
    </div>
  </div>;
}
