"use client";

import type { TaskFilters, TaskGroup, TaskSort, TaskTab } from "@repo/validators/task";

import { trpc } from "@/lib/trpc/api-client";

// Tasks on the client (work FRD, F1 to F3, FR-1 to FR-13). Other tabs and
// people refresh through task.changed and tasks.mine (lib/live/rules.ts);
// this tab refreshes what a change touches as soon as it succeeds.

type MutationError = { data?: { code?: string } | null; message?: string } | null | undefined;

export function taskError(error: MutationError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes at once. Wait a moment and try again.";
  if (code === "UNAUTHORIZED") return "Your session ended. Sign in again to continue.";
  // The server's words: validation, conflicts, permissions and missing tasks.
  if ((code === "BAD_REQUEST" || code === "CONFLICT" || code === "FORBIDDEN" || code === "NOT_FOUND") && error.message && !error.message.startsWith("[")) return error.message;
  if (code === "SERVICE_UNAVAILABLE") return "Tasks aren't available right now. Try again in a moment.";
  return fallback;
}

export type TaskListQuery = { workspaceId: string; tab: TaskTab; filters: TaskFilters; group: TaskGroup; sort: TaskSort };

export function useTaskList(query: TaskListQuery, enabled = true) {
  return trpc.task.list.useInfiniteQuery(
    { ...query, take: 50 },
    {
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      enabled: enabled && Boolean(query.workspaceId),
      // Keep the rows on screen while a filter change loads.
      placeholderData: (previous) => previous,
    },
  );
}

export function useMyTasks(workspaceId?: string) {
  return trpc.task.mine.useQuery({ workspaceId, includeActionItems: true });
}

export function useTaskPrefix(workspaceId: string, enabled = true) {
  return trpc.task.prefix.useQuery({ workspaceId }, { enabled: enabled && Boolean(workspaceId) });
}

export function useDecisionOptions(workspaceId: string, query: string, enabled: boolean, selectedId?: string | null) {
  return trpc.task.decisionOptions.useQuery({ workspaceId, query, selectedId: selectedId ?? undefined }, { enabled: enabled && Boolean(workspaceId), placeholderData: (previous) => previous });
}

// Up to 100 members, for the assignee menu and filter (the menu's filter
// searches these by name).
export function useMemberOptions(workspaceId: string, enabled = true) {
  return trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 }, { enabled: enabled && Boolean(workspaceId), staleTime: 60_000 });
}

// The signed-in member's id ("Me" in menus and filters).
export function useViewerId(): string | null {
  return trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 60_000 }).data?.id ?? null;
}

export function useTaskActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = (taskId?: string) => Promise.all([
    utils.task.list.invalidate({ workspaceId }),
    utils.task.board.invalidate({ workspaceId }),
    utils.task.mine.invalidate(),
    utils.home.needsYou.invalidate(),
    taskId ? utils.task.get.invalidate({ workspaceId, taskId }) : utils.task.get.invalidate(),
    taskId ? utils.task.history.invalidate({ workspaceId, taskId }) : Promise.resolve(),
  ]);
  return {
    create: trpc.task.create.useMutation({ onSuccess: () => void refresh() }),
    update: trpc.task.update.useMutation({
      onSuccess: (task) => {
        utils.task.get.setData({ workspaceId, taskId: task.id }, task);
        void refresh(task.id);
      },
    }),
    bulkUpdate: trpc.task.bulkUpdate.useMutation({ onSuccess: () => void refresh() }),
    remove: trpc.task.delete.useMutation({ onSuccess: () => void refresh() }),
    setPrefix: trpc.task.setPrefix.useMutation({
      onSuccess: (info) => {
        utils.task.prefix.setData({ workspaceId }, info);
        void refresh();
      },
    }),
  };
}
