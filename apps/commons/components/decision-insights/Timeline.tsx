"use client";

import Link from "next/link";
import { CalendarClock } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import { CONFIDENCE_LABELS, DECISION_TYPE_LABELS, REVERSIBILITY_LABELS } from "@repo/validators/decision";
import { OUTCOME_RESULT_LABELS, type OutcomeResult, type RevisitChoice } from "@repo/validators/follow-through";
import type { DeliveryChip as DeliveryChipData } from "@repo/validators/task";

import type { AppRouter } from "@/server/api/root";
import { ErrorState } from "@/components/common/StateNotice";
import { DecisionFiltersBar } from "@/components/decision-insights/DecisionFiltersBar";
import { SavedViewNotice } from "@/components/saved-views/SavedViewNotice";
import { SaveViewButton } from "@/components/saved-views/SaveViewButton";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { Button } from "@/components/ui/Button";
import { SectionLabel, StatusPill } from "@/components/ui/Canopy";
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

function StatusOf({ status }: { status: TimelineItem["status"] }) {
  if (status === "PROPOSED") return <StatusPill tone="proposal" className="!py-px">Proposal</StatusPill>;
  if (status === "DECIDED") return <StatusPill tone="decided" className="!py-px">Decided</StatusPill>;
  return <StatusPill tone="replaced" className="!py-px">Replaced</StatusPill>;
}

function Entry({ item, workspaceId, chip }: { item: TimelineItem; workspaceId: string; chip?: DeliveryChipData }) {
  const replaced = item.status === "SUPERSEDED";
  const dot = item.status === "PROPOSED" ? "bg-on-status-proposal" : replaced ? "bg-on-status-replaced" : "bg-live";
  return <li className="relative min-w-0">
    <span aria-hidden="true" className={`absolute -left-[23px] top-5 size-[9px] rounded-full ring-[3px] ring-canvas ${dot}`} />
    <article className="canopy-lift min-w-0 rounded-[14px] border border-border-subtle bg-surface px-4 py-3.5 shadow-card sm:px-5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-text-muted">
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-secondary">{DECISION_TYPE_LABELS[item.type]}</span>
        <StatusOf status={item.status} />
        <time dateTime={new Date(item.at).toISOString()}>{item.status === "PROPOSED" ? "Proposed" : "Decided"} {dayLabel(item.at)}</time>
      </div>
      <h3 className="mt-2 text-[0.9375rem] leading-snug">
        <Link href={`/workspace/${workspaceId}/decisions/${item.id}`} className={`wrap-anywhere underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring ${replaced ? "text-text-muted line-through decoration-text-muted/60" : "font-medium text-text-primary"}`}>{item.question}</Link>
      </h3>
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs text-text-secondary">
        <span>{item.owner ? <>Owner: <span className="font-medium text-text-primary">{item.owner.label}</span></> : <span className="text-attention-text">No owner</span>}</span>
        {item.confidence ? <StatusPill tone="neutral" className="!py-px">{CONFIDENCE_LABELS[item.confidence]}</StatusPill> : null}
        {item.reversibility ? <StatusPill tone="neutral" className="!py-px">{REVERSIBILITY_LABELS[item.reversibility]}</StatusPill> : null}
        {/* H5 slots (timeline row): work rows replace their own placeholder with one line. */}
        {item.status === "PROPOSED" && !chip?.total ? null : <DeliveryChip workspaceId={workspaceId} decisionId={item.id} chip={chip ?? null} />}
        {/* /H5 slots */}
      </div>
      {item.events.length ? <ul aria-label="This month" className="mt-3 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-t border-border-subtle pt-2.5 text-xs text-text-muted">
        {item.events.map((event, index) => <li key={`${event.kind}-${index}`} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-border" />
          <span>{eventLabel(event)} · <time dateTime={new Date(event.at).toISOString()}>{dayLabel(event.at)}</time></span>
        </li>)}
      </ul> : null}
    </article>
  </li>;
}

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
  const filtered = hasFilters(filters);
  const more = timeline.hasNextPage ? "+" : "";
  const shown = timeline.data ? `${plural(items.length, "decision")}${more}` : undefined;

  return <div className="min-w-0">
    <TopBarActions><SaveViewButton workspaceId={workspaceId} page="TIMELINE" /></TopBarActions>
    <PageIntro
      eyebrow={`${workspace.data?.name ?? "Workspace"} · decision record`}
      title="Timeline"
      meta={<><span>Newest first, by the month each was decided</span>{shown ? <><span aria-hidden="true">·</span><span>{shown}</span></> : null}</>}
    />
    <div className="mt-6">
      <DecisionFiltersBar workspaceId={workspaceId} page="TIMELINE" state={filterState} resultLabel={filtered && shown ? `Showing ${shown}` : undefined} />
    </div>
    <SavedViewNotice workspaceId={workspaceId} className="mt-4" />

    {timeline.isLoading && !timeline.data ? <div role="status" aria-label="Loading the timeline" className="mt-8 space-y-3">
      {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block h-28 animate-pulse rounded-[14px] bg-surface-active" />)}
    </div> : null}
    {timeline.error && !timeline.data ? <div className="mt-8"><ErrorState title="Could not load the timeline" description="The decision record is temporarily unavailable." onRetry={() => void timeline.refetch()} retrying={timeline.isFetching} /></div> : null}
    {timeline.error && timeline.data ? <div className="mt-6"><ErrorState title={timeline.isFetchNextPageError ? "Could not load more decisions" : "Could not refresh the timeline"} description="Already loaded decisions remain available." onRetry={() => void (timeline.isFetchNextPageError ? timeline.fetchNextPage() : timeline.refetch())} retrying={timeline.isFetching} /></div> : null}

    {timeline.data && !items.length ? <div className="mt-8 rounded-2xl border border-dashed border-border px-5 py-8 text-center">
      <span aria-hidden="true" className="mx-auto grid size-11 place-items-center rounded-xl bg-callout text-brand-link"><CalendarClock size={20} /></span>
      {filtered
        ? <><p className="mt-4 font-serif text-[1.375rem] text-text-primary">No decisions match these filters</p>
          <p className="mt-1 text-[0.8125rem] text-text-secondary">Try another type, owner, status or confidence.</p>
          <Button variant="secondary" className="mt-4" onClick={filterState.clear}>Clear filters</Button></>
        : <><p className="mt-4 font-serif text-[1.375rem] text-text-primary">No decisions yet</p>
          <p className="mt-1 text-[0.8125rem] text-text-secondary">Proposals start from a discussion or a comment.</p>
          <Link href={`/workspace/${workspaceId}/discussions`} className="mt-3 inline-flex min-h-9 items-center text-[0.8125rem] font-medium text-brand-link hover:underline">Browse discussions →</Link></>}
    </div> : null}

    {groups.length ? <div className="canopy-stagger mt-8 flex flex-col gap-9">
      {groups.map((group) => <section key={group.month} aria-labelledby={`month-${group.month}`} className="min-w-0">
        <SectionLabel id={`month-${group.month}`} className="mb-3.5">{monthLabel(group.month)} · {group.items.length}</SectionLabel>
        <ol className="ml-1 flex flex-col gap-3 border-l border-border-subtle pl-[18px]">
          {group.items.map((item) => <Entry key={item.id} item={item} workspaceId={workspaceId} chip={chips.get(item.id)} />)}
        </ol>
      </section>)}
    </div> : null}

    {timeline.hasNextPage && !timeline.isFetchNextPageError ? <Button variant="secondary" className="mt-6" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
      {timeline.isFetchingNextPage ? "Loading..." : "Load 50 more"}
    </Button> : null}
  </div>;
}
