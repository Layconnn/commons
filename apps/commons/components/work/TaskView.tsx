"use client";

import Link from "next/link";

import type { TaskDetail } from "@repo/validators/task";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { TaskActivity } from "@/components/work/task/TaskActivity";
import { CycleField } from "@/components/work/cycles/CycleField";
import { CopyBranchName } from "@/components/work/github/CopyBranchName";
import { GitHubLinks } from "@/components/work/github/GitHubLinks";
import { ProjectField } from "@/components/work/projects/ProjectField";
import { WhyPanel } from "@/components/work/why/WhyPanel";
import { ERROR_COPY, STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

// A task's page (work FRD, F3, FR-14; TDD, Client): header, details rail,
// description, Why panel, GitHub section and activity. A reading column of
// about 760 px with the rail docked on the right from 1024 px; on phones the
// rail sits above the description. Each region holds the rows' slot lists.
// Live: task.changed refetches task.get (lib/live/rules.ts).
//
// Row 1 ships this shell; row 3 owns it after row 1 and keeps the slot lists.

// "COM-42" (any case) is a key; anything else is a task id.
const KEY = /^[A-Za-z][A-Za-z0-9]{1,4}-\d{1,6}$/;

export function taskRefInput(workspaceId: string, taskRef: string) {
  const ref = decodeURIComponent(taskRef);
  return KEY.test(ref) ? { workspaceId, key: ref } : { workspaceId, taskId: ref };
}

function TaskLayout({ workspaceId, task }: { workspaceId: string; task: TaskDetail }) {
  return <div className="w-full min-w-0 max-w-none pb-10">
    <header className="canopy-rise border-b border-border-subtle pb-6">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-text-muted">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-secondary">{task.key}</span>
        {task.project ? <><span aria-hidden="true">·</span><Link href={`/workspace/${workspaceId}/projects/${task.project.id}`} className="text-brand-link underline-offset-4 hover:underline">{task.project.name}</Link></> : null}
        <span aria-hidden="true">·</span>
        <span>{STATUS_LABELS[task.status]}</span>
      </div>
      <div className="mt-2 flex min-w-0 flex-wrap items-start justify-between gap-3">
        <h1 id="task-title" className="type-canopy-title min-w-0 flex-[1_1_24rem] text-[2rem] wrap-anywhere sm:text-[2.35rem]">{task.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {/* H5 slots (task header actions): work rows replace their own placeholder with one line. */}
          <CopyBranchName prefix={task.prefixes.current} number={task.number} title={task.title} />
          {/* H5 row 3: <TaskMenu workspaceId={workspaceId} task={task} /> (Copy link, Delete) */}
          {/* /H5 slots */}
        </div>
      </div>
    </header>
    <div className="mt-6 flex min-w-0 flex-col gap-8 lg:flex-row lg:items-start">
      <aside aria-label="Task details" className="w-full min-w-0 lg:order-last lg:w-72 lg:shrink-0">
        <div className="flex min-w-0 flex-col gap-3">
          {/* H5 slots (task rail): work rows replace their own placeholder with one line. */}
          {/* H5 row 2: <TaskRail workspaceId={workspaceId} task={task} /> (status, priority, assignee, due, estimate, decision, created by, source) */}
          <ProjectField workspaceId={workspaceId} taskId={task.id} projectId={task.project?.id ?? null} />
          <CycleField workspaceId={workspaceId} taskId={task.id} cycleId={task.cycle?.id ?? null} />
          {/* /H5 slots */}
        </div>
      </aside>
      <article aria-labelledby="task-title" className="min-w-0 flex-1">
        <div className="mx-auto flex w-full min-w-0 max-w-[47.5rem] flex-col gap-10">
          {/* H5 slots (task body): work rows replace their own placeholder with one line. */}
          {/* H5 row 3: <TaskDescription workspaceId={workspaceId} task={task} /> */}
          {/* /H5 slots */}
          {/* H5 slots (task panels): work rows fill their own component's body. */}
          <WhyPanel workspaceId={workspaceId} taskId={task.id} />
          <GitHubLinks workspaceId={workspaceId} target={{ taskId: task.id }} />
          {/* /H5 slots */}
          {/* H5 slots (task activity): work rows fill their own component's body. */}
          <TaskActivity workspaceId={workspaceId} taskId={task.id} />
          {/* /H5 slots */}
        </div>
      </article>
    </div>
  </div>;
}

export function TaskView({ workspaceId, taskRef }: { workspaceId: string; taskRef: string }) {
  const task = trpc.task.get.useQuery(taskRefInput(workspaceId, taskRef), { retry: false, staleTime: 15_000 });
  if (task.data) return <TaskLayout key={task.data.id} workspaceId={workspaceId} task={task.data} />;
  const code = task.error?.data?.code;
  return <div className="w-full min-w-0 max-w-none py-6">
    {!task.error ? <LoadingState label="Loading task…" />
      : code === "NOT_FOUND" || code === "FORBIDDEN" ? <EmptyState title="Task not found" description={task.error.message.startsWith("Task ") && task.error.message !== "Task not found." ? task.error.message : ERROR_COPY.taskDeleted} />
        : code === "SERVICE_UNAVAILABLE" ? <EmptyState title="Tasks are on their way" description="Tasks, projects and cycles arrive in this workspace soon." />
          : <ErrorState title="Could not load this task" description="Please try again in a moment." onRetry={() => void task.refetch()} retrying={task.isFetching} />}
  </div>;
}
