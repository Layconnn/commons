"use client";

import type { TaskDetail } from "@repo/validators/task";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { TaskActivity } from "@/components/work/task/TaskActivity";
import { TaskDescription } from "@/components/work/task/TaskDescription";
import { TaskHeader } from "@/components/work/task/TaskHeader";
import { TaskMenu } from "@/components/work/task/TaskMenu";
import { CycleField } from "@/components/work/cycles/CycleField";
import { CopyBranchName } from "@/components/work/github/CopyBranchName";
import { GitHubLinks } from "@/components/work/github/GitHubLinks";
import { ProjectField } from "@/components/work/projects/ProjectField";
import { TaskRail } from "@/components/work/tasks/TaskRail";
import { WhyPanel } from "@/components/work/why/WhyPanel";
import { ImportedFrom } from "@/components/imports/ImportedFrom";
import { TaskTeamField } from "@/components/teams/TaskTeamField";
import { ERROR_COPY } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

// A task's page (work FRD, F3, FR-14; TDD, Client): header, details rail,
// description, Why panel, GitHub section and activity. A reading column of
// about 760 px with the rail docked on the right from 1024 px; on phones the
// rail sits above the description. Each region holds the rows' slot lists.
// Live: task.changed refetches task.get (lib/live/rules.ts); task.comments
// and task.changed refetch the activity.
//
// Row 3 owns this view (header, description, activity, menu) and keeps the
// other rows' slot lists.

// "COM-42" (any case) is a key; anything else is a task id.
const KEY = /^[A-Za-z][A-Za-z0-9]{1,4}-\d{1,6}$/;

export function taskRefInput(workspaceId: string, taskRef: string) {
  const ref = decodeURIComponent(taskRef);
  return KEY.test(ref) ? { workspaceId, key: ref } : { workspaceId, taskId: ref };
}

function TaskLayout({ workspaceId, task }: { workspaceId: string; task: TaskDetail }) {
  return <div className="w-full min-w-0 max-w-none pb-10">
    <TaskHeader workspaceId={workspaceId} task={task} actions={<>
      {/* H5 slots (task header actions): work rows replace their own placeholder with one line. */}
      <CopyBranchName prefix={task.prefixes.current} number={task.number} title={task.title} />
      <TaskMenu workspaceId={workspaceId} task={task} />
      {/* /H5 slots */}
    </>} />
    <div className="mt-8 flex min-w-0 flex-col gap-8 lg:flex-row lg:items-start lg:gap-10 xl:gap-14">
      <aside aria-label="Task details" className="w-full min-w-0 lg:order-last lg:w-72 lg:shrink-0 lg:border-l lg:border-border lg:pl-6 xl:w-[21rem] xl:pl-8">
        <div className="flex min-w-0 flex-col gap-3">
          {/* H5 slots (task rail): work rows replace their own placeholder with one line. */}
          <TaskRail workspaceId={workspaceId} task={task} />
          <ProjectField workspaceId={workspaceId} taskId={task.id} projectId={task.project?.id ?? null} />
          <CycleField workspaceId={workspaceId} taskId={task.id} cycleId={task.cycle?.id ?? null} />
          {/* /H5 slots */}
          {/* H7 slots (task rail): enterprise rows fill their own component's body. */}
          <TaskTeamField workspaceId={workspaceId} taskId={task.id} teamId={task.teamId ?? null} />
          <ImportedFrom workspaceId={workspaceId} target={{ taskId: task.id }} />
          {/* /H7 slots */}
        </div>
      </aside>
      <article aria-labelledby="task-title" className="min-w-0 flex-1">
        <div className="flex w-full min-w-0 max-w-[47.5rem] flex-col gap-12">
          {/* H5 slots (task body): work rows replace their own placeholder with one line. */}
          <TaskDescription workspaceId={workspaceId} task={task} />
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
  const code = task.error?.data?.code;
  // A task deleted while open: its refetch says NOT_FOUND, and the last data
  // must not keep showing it.
  const gone = code === "NOT_FOUND" || code === "FORBIDDEN";
  if (task.data && !gone) return <TaskLayout key={task.data.id} workspaceId={workspaceId} task={task.data} />;
  return <div className="w-full min-w-0 max-w-none py-6">
    {!task.error ? <LoadingState label="Loading task…" />
      // Open when it was deleted: say so (FR-14); otherwise the server's words for the key.
      : gone ? <EmptyState title="Task not found" description={!task.data && task.error.message.startsWith("Task ") && task.error.message !== "Task not found." ? task.error.message : ERROR_COPY.taskDeleted} />
        : code === "SERVICE_UNAVAILABLE" ? <EmptyState title="Tasks are on their way" description="Tasks, projects and cycles arrive in this workspace soon." />
          : <ErrorState title="Could not load this task" description="Please try again in a moment." onRetry={() => void task.refetch()} retrying={task.isFetching} />}
  </div>;
}
