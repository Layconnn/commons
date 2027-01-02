"use client";

import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";
import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { CONFIDENCE_LABELS, DECISION_TYPE_LABELS, REVERSIBILITY_LABELS } from "@repo/validators/decision";

import type { AppRouter } from "@/server/api/root";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";
import { reviewProgress } from "@/components/decision/DecisionReviews";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { useDecisionRows } from "@/components/decision/useDecisionRows";
import { DecisionFiltersBar } from "@/components/decision-insights/DecisionFiltersBar";
import { Button } from "@/components/ui/Button";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { SavedViewNotice } from "@/components/saved-views/SavedViewNotice";
import { SaveViewButton } from "@/components/saved-views/SaveViewButton";
import { ExportAdrsButton } from "@/components/work/adr/ExportAdrsDialog";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
import { useDeliveryChips } from "@/components/work/delivery/useDelivery";
import { useDecisionList } from "@/hooks/useDecision";
import { useDecisionFilters } from "@/hooks/useDecisionFilters";
import { hasFilters, serializeFilters } from "@/lib/decision-filters";

type DecisionItem = inferRouterOutputs<AppRouter>["decision"]["listByWorkspace"]["items"][number];
type GroupKey = "waiting" | "proposals" | "decided" | "replaced";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const GROUPS: Array<{ key: GroupKey; label: string; attention?: boolean }> = [
  { key: "waiting", label: "Waiting on you", attention: true },
  { key: "proposals", label: "Proposals" },
  { key: "decided", label: "Decided" },
  { key: "replaced", label: "Replaced" },
];

export function groupOf(item: Pick<DecisionItem, "status" | "review">): GroupKey {
  if (item.status === "PROPOSED") return item.review?.waitingForMe ? "waiting" : "proposals";
  return item.status === "DECIDED" ? "decided" : "replaced";
}

// Where the decision is: who has approved it, or when it was settled.
function progressOf(item: DecisionItem) {
  if (item.status === "PROPOSED") return item.review ? reviewProgress(item.review) : `Open ${timeAgo(item.createdAt)}`;
  return `${item.status === "SUPERSEDED" ? "Replaced" : "Decided"} ${timeAgo(item.updatedAt)}`;
}

// The grouped list beside the record (dashboard redesign, Decisions v2):
// what waits on the member first, then open proposals, decided and replaced.
// The filter narrows the loaded records by their question; type, owner,
// status, confidence and health filters (FR-34, FR-35) come from the address
// and narrow the list on the server. One table a group; beside a record there is
// room for the question and its menu, and the group says where it stands.
export function DecisionRail({ workspaceId, selectedId }: { workspaceId: string; selectedId?: string }) {
  const filterState = useDecisionFilters("DECISIONS");
  const filtered = hasFilters(filterState.filters);
  const decisions = useDecisionList(workspaceId, filterState.filters);
  const [filter, setFilter] = useState("");
  // A record opens with the list's filters in its address, so the list beside it
  // and the way back keep them.
  const serialized = serializeFilters(filterState.filters, "DECISIONS");
  const address = serialized ? `?${serialized}` : "";
  const items = decisions.data?.pages.flatMap((page) => page.items) ?? [];
  // H5 row 4: one delivery.chips query for the loaded decisions (FR-22).
  const chips = useDeliveryChips(workspaceId, items.map((item) => item.id));
  const query = filter.trim().toLowerCase();
  const shown = query ? items.filter((item) => item.question.toLowerCase().includes(query)) : items;
  const counts = {
    proposals: items.filter((item) => item.status === "PROPOSED").length,
    waiting: items.filter((item) => groupOf(item) === "waiting").length,
  };
  const { actions, dialogs } = useDecisionRows(workspaceId);
  const more = decisions.hasNextPage ? "+" : "";
  const Title = selectedId ? "h2" : "h1";

  return <nav aria-label="Decision list" className="canopy-rise min-w-0">
    <div>
      <Title className={selectedId ? "type-section-title m-0" : "type-canopy-title m-0 text-[2.125rem] min-[801px]:text-[2.875rem]"}>Decisions</Title>
      {decisions.data ? <p className={`${selectedId ? "mt-1 text-sm" : "mt-3 text-[1.0625rem]"} text-text-secondary`}>
        {plural(items.length, "record")}{more} · {plural(counts.proposals, "proposal")}
        {counts.waiting ? <> · <span className="font-semibold text-attention-text">{counts.waiting} waiting on you</span></> : null}
      </p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SaveViewButton workspaceId={workspaceId} page="DECISIONS" />
        {/* H5 slots (decisions toolbar): work rows replace their own placeholder with one line. */}
        <ExportAdrsButton workspaceId={workspaceId} />
        {/* /H5 slots */}
      </div>
    </div>
    <SavedViewNotice workspaceId={workspaceId} className="mt-3" />

    <label className="mt-4 flex min-h-9 items-center gap-2 rounded-sm max-w-xl border border-control-border bg-surface px-2.5 text-text-muted canopy-field-frame pointer-coarse:min-h-11">
      <Search size={14} aria-hidden="true" />
      <span className="sr-only">Filter decisions</span>
      <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter decisions" className="canopy-inset min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted" />
    </label>

    {decisions.isLoading && !decisions.data ? <div role="status" aria-label="Loading decisions" className="mt-5 space-y-2">
      {[1, 2, 3, 4].map((row) => <span key={row} aria-hidden="true" className="block h-14 animate-pulse rounded-sm bg-surface-active" />)}
    </div> : null}
    {decisions.error && !decisions.data ? <div className="mt-5"><ErrorState title="Could not load decisions" description="The decision record is temporarily unavailable." onRetry={() => void decisions.refetch()} retrying={decisions.isFetching} /></div> : null}
    {decisions.error && decisions.data ? <div className="mt-4"><ErrorState title={decisions.isFetchNextPageError ? "Could not load more decisions" : "Could not refresh decisions"} description="Already loaded decisions remain available." onRetry={() => void (decisions.isFetchNextPageError ? decisions.fetchNextPage() : decisions.refetch())} retrying={decisions.isFetching} /></div> : null}

    <DecisionFiltersBar workspaceId={workspaceId} page="DECISIONS" state={filterState} compact />

    {decisions.data && !items.length && filtered ? <div className="mt-8 border-t border-border pt-6">
      <p className="type-section-title">No decisions match</p>
      <p className="mt-1.5 max-w-[60ch] text-text-secondary">Nothing in this workspace fits these filters.</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={filterState.clear}>Clear filters</Button>
    </div> : null}
    {decisions.data && !items.length && !filtered ? <div className="mt-8 border-t border-border pt-6">
      <p className="type-section-title">No decisions yet</p>
      <p className="mt-1.5 max-w-[60ch] text-text-secondary">Open a discussion and propose a decision to keep its reasoning here.</p>
      <Link href={`/workspace/${workspaceId}/discussions`} className="mt-3 inline-flex min-h-9 items-center text-sm font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">Browse discussions</Link>
    </div> : null}
    {items.length && !shown.length ? <p role="status" className="mt-5 text-sm text-text-secondary">No loaded decision matches &ldquo;{filter.trim()}&rdquo;.</p> : null}

    {GROUPS.map((group) => ({ group, groupItems: shown.filter((item) => groupOf(item) === group.key) })).filter(({ groupItems }) => groupItems.length).map(({ group, groupItems }, index) => {
      return <section key={group.key} aria-labelledby={`rail-${group.key}`} className={selectedId ? "mt-5" : "mt-8"}>
        <h2 id={`rail-${group.key}`} className={`m-0 mb-1.5 ${selectedId ? "type-canopy-label" : "type-card-title"} ${group.attention ? "!text-attention-text" : ""}`}>{group.label} · {groupItems.length}</h2>
        <DataTable
          label={group.label}
          hideHeader={Boolean(selectedId) || index > 0}
          rows={groupItems}
          rowKey={(item) => item.id}
          rowName={(item) => item.question}
          rowProps={(item) => item.id === selectedId ? { className: "bg-surface-active" } : {}}
          columns={[
            { key: "question", header: "Decision", cell: (item) => <RowTitle>
              <RowLink href={`/workspace/${workspaceId}/decisions/${item.id}${address}`} aria-current={item.id === selectedId ? "page" : undefined}
                className={item.status === "SUPERSEDED" ? "text-text-muted line-through decoration-text-muted/60" : ""}>{item.question}</RowLink>
            </RowTitle> },
            { key: "status", header: "Status", width: "w-28", from: "sm", cell: (item) => <DecisionStatus status={item.status} /> },
            { key: "progress", header: "Progress", width: "w-44", from: "lg", cell: progressOf },
            { key: "type", header: "Type", width: "w-28", from: "lg", cell: (item) => DECISION_TYPE_LABELS[item.type] },
            // H5 row 4 (FR-22): a proposal without tasks has nothing to deliver yet.
            { key: "delivery", header: "Delivery", width: "w-32", from: "xl", cell: (item) => item.status === "PROPOSED" && !chips.get(item.id)?.total ? "Not yet" : <DeliveryChip workspaceId={workspaceId} decisionId={item.id} chip={chips.get(item.id) ?? null} /> },
            { key: "confidence", header: "Confidence", width: "w-40", from: "2xl", cell: (item) => item.confidence ? CONFIDENCE_LABELS[item.confidence] : "Not set" },
            { key: "by", header: "Proposed by", width: "w-32", from: "2xl", cell: (item) => item.createdByLabel },
            { key: "undo", header: "Undoing it", from: "details", cell: (item) => item.reversibility ? REVERSIBILITY_LABELS[item.reversibility] : "Not set" },
          ]}
          button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${workspaceId}/decisions/${item.id}${address}` })}
          actions={(item) => actions(item)}
        />
      </section>;
    })}

    {decisions.hasNextPage && !decisions.isFetchNextPageError ? <Button variant="ghost" className="mt-3 w-full" disabled={decisions.isFetchingNextPage} onClick={() => void decisions.fetchNextPage()}>{decisions.isFetchingNextPage ? "Loading..." : "Load more decisions"}</Button> : null}
    {dialogs}
  </nav>;
}
