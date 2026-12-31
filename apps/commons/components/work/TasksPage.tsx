"use client";

import { Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useState } from "react";

import { BOARD_GROUPS, type BoardGroup, type TaskFilters, type TaskGroup, type TaskSort, type TaskTab } from "@repo/validators/task";
import { SavedViewNotice } from "@/components/saved-views/SavedViewNotice";
import { SaveViewButton } from "@/components/saved-views/SaveViewButton";
import { Board } from "@/components/work/board/Board";
import { FilterBar } from "@/components/work/tasks/FilterBar";
import { GroupSortMenu } from "@/components/work/tasks/GroupSortMenu";
import { TaskForm, useCreateTaskShortcut, type TaskFormDefaults } from "@/components/work/tasks/TaskForm";
import { TaskList } from "@/components/work/tasks/TaskList";
import { Button } from "@/components/ui/Button";
import { Kbd } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { describeTaskState, parseTaskQuery, serializeTaskQuery, TAB_LABELS, type TaskLayout, type TaskPageState } from "@/lib/work/task-filters";

// The Tasks page (work FRD, F2, FR-5 to FR-7): tabs, filters, grouping and
// sorts, as a list or a board, full content width. The page's state lives in
// the address (lib/work/task-filters.ts), so the back button, links and
// saved views (page TASKS) restore it. New task (or C) opens the form;
// ?new=1 (Cmd-K "New task") opens it on arrival. Live: task.changed
// refetches task.list and task.board (lib/live/rules.ts).

type View = TaskLayout;

function TasksPageInner({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const search = params?.toString() ?? "";
  const state = useMemo(() => parseTaskQuery(search).state, [search]);
  const [form, setForm] = useState<{ open: boolean; defaults?: TaskFormDefaults }>(() => ({ open: params?.get("new") === "1" }));

  const navigate = useCallback((next: TaskPageState) => {
    const query = serializeTaskQuery(next);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [router, pathname]);
  const patch = (change: Partial<TaskPageState>) => navigate({ ...state, ...change });

  const openForm = useCallback((defaults?: TaskFormDefaults) => setForm({ open: true, defaults }), []);
  const closeForm = () => {
    setForm({ open: false });
    // Cmd-K's ?new=1 is used once.
    if (params?.get("new")) navigate(state);
  };
  useCreateTaskShortcut(useCallback(() => openForm(), [openForm]), !form.open);

  const view: View = state.layout;
  const setView = (layout: View) => patch({ layout });
  const filters: TaskFilters = state.filters;
  const group: BoardGroup = (BOARD_GROUPS as readonly string[]).includes(state.group) ? state.group as BoardGroup : "status";

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow="Work"
      title="Tasks"
      actions={<>
        <SaveViewButton workspaceId={workspaceId} page="TASKS" summary={describeTaskState(state)} />
        <SegmentedControl<View> label="View" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }]} />
        <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => openForm()} aria-keyshortcuts="C">
          New task <span className="ml-1 hidden sm:inline"><Kbd>C</Kbd></span>
        </Button>
      </>}
    />
    <SavedViewNotice workspaceId={workspaceId} className="mt-4" />
    <div className="mt-5 flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <SegmentedControl<TaskTab>
          label="Which tasks"
          value={state.tab}
          onChange={(tab) => patch({ tab })}
          options={(Object.keys(TAB_LABELS) as TaskTab[]).map((tab) => ({ value: tab, label: TAB_LABELS[tab] }))}
        />
        {view === "list" ? <GroupSortMenu group={state.group} sort={state.sort} onGroup={(next: TaskGroup) => patch({ group: next })} onSort={(next: TaskSort) => patch({ sort: next })} /> : null}
      </div>
      <FilterBar key={workspaceId} workspaceId={workspaceId} filters={filters} onChange={(next) => patch({ filters: next })} />
    </div>
    <div className="mt-6 min-w-0">
      {/* H5 slots (tasks view switch): work rows replace their own placeholder with one line. */}
      {view === "list" ? <TaskList query={{ workspaceId, tab: state.tab, filters, group: state.group, sort: state.sort }} onCreate={openForm} /> : null}
      {view === "board" ? <Board workspaceId={workspaceId} filters={filters} group={group} /> : null}
      {/* /H5 slots */}
    </div>
    <TaskForm workspaceId={workspaceId} open={form.open} onClose={closeForm} defaults={form.defaults} />
  </div>;
}

// useSearchParams needs a Suspense boundary on statically rendered pages.
export function TasksPage({ workspaceId }: { workspaceId: string }) {
  return <Suspense fallback={null}><TasksPageInner workspaceId={workspaceId} /></Suspense>;
}
