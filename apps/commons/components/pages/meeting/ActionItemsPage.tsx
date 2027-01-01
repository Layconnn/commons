"use client";

import { ListChecks } from "lucide-react";
import { useState } from "react";

import type { ActionItem } from "@repo/validators/meeting";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useWorkspaceList } from "@/hooks/useWorkspace";
import { EMPTY_COPY } from "@/lib/pages/labels";
import { dueState, localToday, type DueState } from "@/lib/pages/meeting";
import { ConvertToTask } from "@/components/work/delivery/ConvertToTask";

import { ActionItemRow } from "./ActionItemRow";
import { meetingError, useMyActionItems } from "./useMeeting";

// My action items (knowledge FRD, F14 step 5; FR-69): every open to-do with
// the member's @name in a page they can read, across their workspaces,
// grouped by when it is due (overdue, today, upcoming, undated), each with
// Done, its owner chip, its due date and a link to its line in the page.
// "Done too" adds the ticked ones. Opening the list counts as seeing new
// items, so they leave "Needs you" unless due. Live: page.tasks (personal)
// refreshes it in every tab when an item is assigned, ticked or changed.

type Item = Omit<ActionItem, "dueOn" | "checkedAt"> & { dueOn: Date | string | null; checkedAt: Date | string | null };
type Show = "open" | "all";

const GROUPS: { state: DueState; title: string }[] = [
  { state: "overdue", title: "Overdue" },
  { state: "today", title: "Today" },
  { state: "upcoming", title: "Upcoming" },
  { state: "none", title: "No due date" },
];

export function ActionItemsPage() {
  const [show, setShow] = useState<Show>("open");
  const list = useMyActionItems(show === "all");
  const workspaces = useWorkspaceList();
  const names = new Map((workspaces.data?.items ?? []).map((workspace) => [workspace.workspaceId, workspace.name]));
  const today = localToday();
  const items: Item[] = list.data ?? [];
  const open = items.filter((item) => !item.checked);
  const done = items.filter((item) => item.checked);

  const section = (id: string, title: string, rows: Item[]) => <section key={id} aria-labelledby={id}>
    <h2 id={id} className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{title} · {rows.length}</h2>
    <ul aria-label={title} className="canopy-rise m-0 list-none overflow-hidden rounded-2xl border border-border-subtle bg-surface p-0 shadow-card">
      {rows.map((item) => <li key={item.id} className="canopy-row border-t border-border-subtle px-4 py-3.5 first:border-t-0 sm:px-5">
        <ActionItemRow item={item} page today={today}>
          {names.size > 1 && names.get(item.workspaceId) ? <p className="m-0 mt-1 text-xs text-text-muted">{names.get(item.workspaceId)}</p> : null}
          {/* H5 slots (action item): work rows fill their own component's body. */}
          {item.checked && !item.task ? null : <ConvertToTask workspaceId={item.workspaceId} pageId={item.pageId} blockId={item.blockId} task={item.task} privatePage={item.privatePage} />}
          {/* /H5 slots */}
        </ActionItemRow>
      </li>)}
    </ul>
  </section>;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <header className="canopy-rise border-b border-border-subtle pb-5">
      <p className="type-canopy-label m-0 text-xs tracking-[0.06em]">Just for you</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="type-canopy-title text-[2.35rem] sm:text-[2.875rem]">My action items</h1>
        <SegmentedControl<Show> label="Which action items" value={show} onChange={setShow} options={[{ value: "open", label: "Open", count: open.length }, { value: "all", label: "Done too" }]} />
      </div>
      <p className="mt-3 max-w-[64ch] text-[0.8125rem] leading-6 text-text-muted">To-dos with your @name in pages you can read, in every workspace. Ticking one here ticks it in its page for everyone.</p>
    </header>
    <div className="mt-6 space-y-8">
      {list.isLoading ? <LoadingState label="Loading your action items…" /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load your action items" description={meetingError(list.error, "Please try again in a moment.") ?? undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !open.length && !done.length ? <div className="rounded-2xl border border-dashed border-border px-6 py-9">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><ListChecks size={18} /></span>
        <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">All clear</h2>
        <p className="mt-1 text-sm leading-6 text-text-secondary">{EMPTY_COPY.actionItems}</p>
      </div> : null}
      {GROUPS.map((group) => {
        const rows = open.filter((item) => dueState(item.dueOn, today) === group.state);
        return rows.length ? section(`action-items-${group.state}`, group.title, rows) : null;
      })}
      {done.length ? section("action-items-done", "Done", done) : null}
    </div>
  </div>;
}
