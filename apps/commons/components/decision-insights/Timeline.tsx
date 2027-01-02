"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { inferRouterOutputs } from "@trpc/server";
import { CONFIDENCE_LABELS, DECISION_TYPE_LABELS, REVERSIBILITY_LABELS } from "@repo/validators/decision";
import { OUTCOME_RESULT_LABELS, type OutcomeResult, type RevisitChoice } from "@repo/validators/follow-through";

import type { AppRouter } from "@/server/api/root";
import { ErrorState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { useDecisionRows } from "@/components/decision/useDecisionRows";
import { DecisionFiltersBar } from "@/components/decision-insights/DecisionFiltersBar";
import { SavedViewNotice } from "@/components/saved-views/SavedViewNotice";
import { SaveViewButton } from "@/components/saved-views/SaveViewButton";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { Button } from "@/components/ui/Button";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { PageIntro } from "@/components/ui/PageIntro";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
import { useDeliveryChips } from "@/components/work/delivery/useDelivery";
import { useDecisionFilters } from "@/hooks/useDecisionFilters";
import { useDecisionTimeline } from "@/hooks/useDecisionInsights";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { hasFilters } from "@/lib/decision-filters";

export type TimelineItem = inferRouterOutputs<AppRouter>["decisionInsights"]["timeline"]["items"][number];
type TimelineEvent = TimelineItem["events"][number];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// Months and days are UTC, the same calendar the server groups by.
export function monthLabel(month: string) {
  const [year, index] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, index - 1, 1)));
}

const dayLabel = (value: Date | string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(value));

const REVISIT_WORDS: Record<RevisitChoice, string> = {
  KEEP_NEXT: "kept, next revisit set",
  KEEP_DONE: "kept, no further revisit",
  SUPERSEDE: "to be replaced",
};

export function eventLabel(event: Pick<TimelineEvent, "kind" | "detail">) {
  switch (event.kind) {
    case "PROPOSED": return "Proposed";
    case "FINALIZED": return "Finalized";
    case "SUPERSEDED": return "Replaced";
    case "REVISITED": return event.detail && event.detail in REVISIT_WORDS ? `Revisited: ${REVISIT_WORDS[event.detail as RevisitChoice]}` : "Revisited";
    case "OUTCOME_REVIEWED": return event.detail && event.detail in OUTCOME_RESULT_LABELS ? `Outcome reviewed: ${OUTCOME_RESULT_LABELS[event.detail as OutcomeResult]}` : "Outcome reviewed";
  }
}

// Consecutive items of the same month, in the order the server sent them.
export function groupByMonth(items: TimelineItem[]) {
  const groups: Array<{ month: string; items: TimelineItem[] }> = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last?.month === item.month) last.items.push(item);
    else groups.push({ month: item.month, items: [item] });
  }
  return groups;
}

const eventLine = (event: TimelineEvent) => `${eventLabel(event)} ${dayLabel(event.at)}`;

// Decisions → Timeline (FRD F11, FR-33, FR-34): grouped by month of the
// decided date (created, for proposals), newest first, 50 at a time.
export function Timeline({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const filterState = useDecisionFilters("TIMELINE");
  const { filters } = filterState;
  const timeline = useDecisionTimeline(workspaceId, filters);
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];
  // H5 row 4: one delivery.chips query for the loaded decisions (FR-22).
  const chips = useDeliveryChips(workspaceId, items.map((item) => item.id));
  const groups = groupByMonth(items);
  const { actions, dialogs } = useDecisionRows(workspaceId);
  const filtered = hasFilters(filters);
  const more = timeline.hasNextPage ? "+" : "";
  const shown = timeline.data ? `${plural(items.length, "decision")}${more}` : undefined;

  return <div className="min-w-0">
    <TopBarActions><SaveViewButton workspaceId={workspaceId} page="TIMELINE" /></TopBarActions>
    <PageIntro
      eyebrow={`${workspace.data?.name ?? "Workspace"} · decision record`}
      title="Timeline"
      meta={<div className={metaLine}><span>Newest first, by the month each was decided</span>{shown ? <span className={metaDot}>{shown}</span> : null}</div>}
    />
    <div className="mt-6">
      <DecisionFiltersBar workspaceId={workspaceId} page="TIMELINE" state={filterState} resultLabel={filtered && shown ? `Showing ${shown}` : undefined} />
    </div>
    <SavedViewNotice workspaceId={workspaceId} className="mt-4" />

    {timeline.isLoading && !timeline.data ? <div role="status" aria-label="Loading the timeline" className="mt-8 space-y-3">
      {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block h-28 animate-pulse rounded-sm bg-surface-active" />)}
    </div> : null}
    {timeline.error && !timeline.data ? <div className="mt-8"><ErrorState title="Could not load the timeline" description="The decision record is temporarily unavailable." onRetry={() => void timeline.refetch()} retrying={timeline.isFetching} /></div> : null}
    {timeline.error && timeline.data ? <div className="mt-6"><ErrorState title={timeline.isFetchNextPageError ? "Could not load more decisions" : "Could not refresh the timeline"} description="Already loaded decisions remain available." onRetry={() => void (timeline.isFetchNextPageError ? timeline.fetchNextPage() : timeline.refetch())} retrying={timeline.isFetching} /></div> : null}

    {timeline.data && !items.length ? <div className="mt-8 border-y border-border py-10">
      {filtered
        ? <><p className="type-section-title m-0">No decisions match these filters</p>
          <p className="m-0 mt-2 text-text-secondary">Try another type, owner, status or confidence.</p>
          <Button variant="secondary" className="mt-4" onClick={filterState.clear}>Clear filters</Button></>
        : <><p className="type-section-title m-0">No decisions yet</p>
          <p className="m-0 mt-2 text-text-secondary">Proposals start from a discussion or a comment.</p>
          <Link href={`/workspace/${workspaceId}/discussions`} className="mt-3 inline-flex min-h-9 pointer-coarse:min-h-11 items-center text-sm font-medium text-brand-link hover:underline">Browse discussions →</Link></>}
    </div> : null}

    {groups.length ? <div className="canopy-stagger mt-8 flex flex-col gap-12">
      {groups.map((group, index) => <section key={group.month} aria-labelledby={`month-${group.month}`} className="min-w-0">
        <h2 id={`month-${group.month}`} className="type-section-title m-0 mb-1">{monthLabel(group.month)} · {group.items.length}</h2>
        <DataTable
          label={monthLabel(group.month)}
          hideHeader={index > 0}
          rows={group.items}
          rowKey={(item) => item.id}
          rowName={(item) => item.question}
          columns={[
            { key: "question", header: "Decision", cell: (item) => <RowTitle>
              <RowLink href={`/workspace/${workspaceId}/decisions/${item.id}`} className={item.status === "SUPERSEDED" ? "text-text-muted line-through decoration-text-muted/60" : ""}>{item.question}</RowLink>
            </RowTitle> },
            { key: "day", header: "Day", width: "w-20", from: "sm", cell: (item) => <time dateTime={new Date(item.at).toISOString()}>{dayLabel(item.at)}</time> },
            { key: "status", header: "Status", width: "w-24 @min-[30rem]:w-28", cell: (item) => <DecisionStatus status={item.status} /> },
            { key: "type", header: "Type", width: "w-28", from: "xl", cell: (item) => DECISION_TYPE_LABELS[item.type] },
            { key: "owner", header: "Owner", width: "w-32", from: "lg", cell: (item) => item.owner?.label ?? <span className="text-attention-text">No owner</span> },
            { key: "confidence", header: "Confidence", width: "w-40", from: "xl", cell: (item) => item.confidence ? CONFIDENCE_LABELS[item.confidence] : "Not set" },
            { key: "undo", header: "Undoing it", width: "w-36", from: "2xl", cell: (item) => item.reversibility ? REVERSIBILITY_LABELS[item.reversibility] : "Not set" },
            // H5 row 4 (FR-22): a proposal without tasks has nothing to deliver yet.
            { key: "delivery", header: "Delivery", width: "w-32", from: "2xl", cell: (item) => item.status === "PROPOSED" && !chips.get(item.id)?.total ? "Not yet" : <DeliveryChip workspaceId={workspaceId} decisionId={item.id} chip={chips.get(item.id) ?? null} /> },
            { key: "events", header: "This month", from: "details", cell: (item) => item.events.map(eventLine).join(", ") || "Nothing else" },
          ]}
          button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${workspaceId}/decisions/${item.id}` })}
          actions={(item) => actions(item)}
        />
      </section>)}
    </div> : null}

    {timeline.hasNextPage && !timeline.isFetchNextPageError ? <Button variant="secondary" className="mt-6" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
      {timeline.isFetchingNextPage ? "Loading..." : "Load 50 more"}
    </Button> : null}
    {dialogs}
  </div>;
}
