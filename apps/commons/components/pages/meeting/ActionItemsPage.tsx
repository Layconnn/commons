"use client";

import { useState } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useWorkspaceList } from "@/hooks/useWorkspace";
import { EMPTY_COPY } from "@/lib/pages/labels";
import { dueState, localToday, type DueState } from "@/lib/pages/meeting";

import { useActionItemMenu } from "./ActionItemActions";
import { ActionItemTable, type ActionItemEntry } from "./ActionItemTable";
import { meetingError, useMyActionItems } from "./useMeeting";

// My action items (knowledge FRD, F14 step 5; FR-69): every open to-do with
// the member's @name in a page they can read, across their workspaces,
// grouped by when it is due (overdue, today, upcoming, undated), one table
// a group: Done, its due date, its page and its menu of actions.
// "Done too" adds the ticked ones. Opening the list counts as seeing new
// items, so they leave "Needs you" unless due. Live: page.tasks (personal)
// refreshes it in every tab when an item is assigned, ticked or changed.

type Show = "open" | "all";

const GROUPS: { state: DueState; title: string }[] = [
  { state: "overdue", title: "Overdue" },
  { state: "today", title: "Today" },
  { state: "upcoming", title: "Upcoming" },
  { state: "none", title: "No due date" },
];

export function ActionItemsPage() {
  const [show, setShow] = useState<Show>("open");
  const menu = useActionItemMenu();
  const list = useMyActionItems(show === "all");
  const workspaces = useWorkspaceList();
  const names = new Map((workspaces.data?.items ?? []).map((workspace) => [workspace.workspaceId, workspace.name]));
  const today = localToday();
  const items: ActionItemEntry[] = list.data ?? [];
  const open = items.filter((item) => !item.checked);
  const done = items.filter((item) => item.checked);

  const groups = [
    ...GROUPS.map((group) => ({ id: `action-items-${group.state}`, title: group.title, rows: open.filter((item) => dueState(item.dueOn, today) === group.state) })),
    { id: "action-items-done", title: "Done", rows: done },
  ].filter((group) => group.rows.length);

  const section = (id: string, title: string, rows: ActionItemEntry[], hideHeader: boolean) => <section key={id} aria-labelledby={id}>
    <h2 id={id} className="type-card-title m-0 mb-2">{title} · {rows.length}</h2>
    <ActionItemTable label={title} items={rows} menu={menu} hideHeader={hideHeader} workspaceNames={names.size > 1 ? names : undefined} today={today} />
  </section>;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <header className="canopy-rise border-b border-border pb-7">
      <p className="type-canopy-label m-0">Just for you</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="type-canopy-title text-[2.125rem] sm:text-[2.875rem]">My action items</h1>
        <SegmentedControl<Show> label="Which action items" value={show} onChange={setShow} options={[{ value: "open", label: "Open", count: open.length }, { value: "all", label: "Done too" }]} />
      </div>
      <p className="m-0 mt-4 max-w-[64ch] text-text-secondary">To-dos with your @name in pages you can read, in every workspace. Ticking one here ticks it in its page for everyone.</p>
    </header>
    <div className="mt-6 space-y-8">
      {list.isLoading ? <LoadingState label="Loading your action items…" /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load your action items" description={meetingError(list.error, "Please try again in a moment.") ?? undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !open.length && !done.length ? <EmptyState title="All clear" description={EMPTY_COPY.actionItems} /> : null}
      {groups.map((group, index) => section(group.id, group.title, group.rows, index > 0))}
      {menu.dialogs}
    </div>
  </div>;
}
