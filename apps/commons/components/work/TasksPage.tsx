"use client";

import { useState } from "react";

import type { BoardGroup, TaskFilters } from "@repo/validators/task";
import { EmptyState } from "@/components/common/StateNotice";
import { Board } from "@/components/work/board/Board";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

// The Tasks page (work FRD, F2, FR-5 to FR-7): tabs, filters, grouping and
// sorts, as a list or a board, full content width. Live: task.changed
// refetches task.list and task.board (lib/live/rules.ts).
//
// Row 1 ships this shell; row 2 owns it after row 1 and keeps the slot list.

type View = "list" | "board";

export function TasksPage({ workspaceId }: { workspaceId: string }) {
  const [view, setView] = useState<View>("list");
  // Row 2 keeps these in the address with the saved views (FR-7).
  const filters: TaskFilters = {};
  const group: BoardGroup = "status";

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow="Work"
      title="Tasks"
      actions={<SegmentedControl<View> label="View" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }]} />}
    />
    <div className="mt-6 min-w-0">
      {/* H5 slots (tasks view switch): work rows replace their own placeholder with one line. */}
      {/* H5 row 2: {view === "list" ? <TaskList workspaceId={workspaceId} filters={filters} /> : null} */}
      {view === "board" ? <Board workspaceId={workspaceId} filters={filters} group={group} /> : null}
      {/* /H5 slots */}
      {view === "list" ? <EmptyState title="Tasks are on their way" description="Tasks, projects and cycles arrive in this workspace soon." /> : null}
    </div>
  </div>;
}
