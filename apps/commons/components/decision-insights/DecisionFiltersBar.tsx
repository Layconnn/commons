"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useId, type ReactNode } from "react";
import {
  CONFIDENCE_LABELS,
  DECISION_CONFIDENCES,
  DECISION_TYPE_LABELS,
  DECISION_TYPES,
  type DecisionFilters,
} from "@repo/validators/decision";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { HEALTH_FILTER_LABELS } from "@/components/decision-insights/healthMeta";
import { TeamFilter } from "@/components/teams/TeamFilter";
import type { useDecisionFilters } from "@/hooks/useDecisionFilters";
import { PAGE_FILTERS, hasFilters } from "@/lib/decision-filters";
import { trpc } from "@/lib/trpc/api-client";

export const STATUS_FILTER_LABELS = { PROPOSED: "Proposals", DECIDED: "Decided", SUPERSEDED: "Replaced" } as const;

const selectClass = "min-h-9 pointer-coarse:min-h-11 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm text-text-primary pointer-coarse:min-h-11";

type FilterState = ReturnType<typeof useDecisionFilters>;

// The owners a filter can name: the workspace's members (first 100), plus the
// one in the address if it is not among them.
function useOwnerOptions(workspaceId: string, selected: string | undefined) {
  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 }, { enabled: Boolean(workspaceId) });
  const options = (members.data?.items ?? []).map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (selected && selected !== "none" && !options.some((option) => option.id === selected)) options.unshift({ id: selected, label: "Selected member" });
  return options;
}

// Filters for type, owner (with "No owner"), status and confidence (FR-34),
// kept in the address by useDecisionFilters. `compact` stacks them for the
// decision list's narrow column; otherwise they sit in one toolbar row.
export function DecisionFiltersBar({ workspaceId, page, state, compact = false, resultLabel }: {
  workspaceId: string;
  page: Extract<SavedViewPage, "DECISIONS" | "TIMELINE">;
  state: FilterState;
  compact?: boolean;
  // "12 decisions": what the filters currently show, announced politely.
  resultLabel?: string;
}) {
  const { filters, stale, setFilter, clear } = state;
  const owners = useOwnerOptions(workspaceId, filters.owner);
  const id = useId();
  const offered = new Set(PAGE_FILTERS[page]);
  const field = (label: string, key: keyof DecisionFilters, control: ReactNode) => offered.has(key)
    ? <div className="flex min-w-0 flex-col gap-1"><label htmlFor={`${id}-${key}`} className="text-xs text-text-secondary">{label}</label>{control}</div>
    : null;

  return <section aria-label="Decision filters" className={compact ? "mt-4" : "canopy-rise"}>
    <div className={compact ? "grid max-w-5xl grid-cols-[repeat(auto-fit,minmax(min(10rem,calc(50%_-_4px)),1fr))] gap-2" : "grid grid-cols-2 gap-3 min-[1080px]:grid-cols-4 xl:flex xl:flex-wrap xl:items-end"}>
      {!compact ? <p className="col-span-full m-0 inline-flex items-center gap-2 text-xs font-medium text-text-muted xl:col-auto xl:mr-2 xl:min-h-9">
        <SlidersHorizontal size={14} aria-hidden="true" />Filters
      </p> : null}
      {field("Type", "type", <select id={`${id}-type`} value={filters.type ?? ""} onChange={(event) => setFilter("type", (event.target.value || undefined) as DecisionFilters["type"])} className={`${selectClass} ${compact ? "" : "xl:w-40"}`}>
        <option value="">All types</option>
        {DECISION_TYPES.map((type) => <option key={type} value={type}>{DECISION_TYPE_LABELS[type]}</option>)}
      </select>)}
      {field("Owner", "owner", <select id={`${id}-owner`} value={filters.owner ?? ""} onChange={(event) => setFilter("owner", event.target.value || undefined)} className={`${selectClass} ${compact ? "" : "xl:w-48"}`}>
        <option value="">Anyone</option>
        <option value="none">No owner</option>
        {owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.label}</option>)}
      </select>)}
      {field("Status", "status", <select id={`${id}-status`} value={filters.status ?? ""} onChange={(event) => setFilter("status", (event.target.value || undefined) as DecisionFilters["status"])} className={`${selectClass} ${compact ? "" : "xl:w-40"}`}>
        <option value="">Any status</option>
        {(Object.keys(STATUS_FILTER_LABELS) as Array<keyof typeof STATUS_FILTER_LABELS>).map((status) => <option key={status} value={status}>{STATUS_FILTER_LABELS[status]}</option>)}
      </select>)}
      {field("Confidence", "confidence", <select id={`${id}-confidence`} value={filters.confidence ?? ""} onChange={(event) => setFilter("confidence", (event.target.value || undefined) as DecisionFilters["confidence"])} className={`${selectClass} ${compact ? "" : "xl:w-44"}`}>
        <option value="">Any confidence</option>
        {DECISION_CONFIDENCES.map((confidence) => <option key={confidence} value={confidence}>{CONFIDENCE_LABELS[confidence]}</option>)}
      </select>)}
      {/* H7 slots (decision filters): enterprise rows fill their own component's body. */}
      {offered.has("team") ? <TeamFilter workspaceId={workspaceId} value={filters.team} onChange={(team) => setFilter("team", team)} variant="decisions" /> : null}
      {/* /H7 slots */}
    </div>

    {filters.health || hasFilters(filters) || stale.length || resultLabel ? <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 text-sm text-text-muted">
      {filters.health && offered.has("health") ? <span className="inline-flex min-h-7 items-center gap-1 rounded-sm bg-attention-soft py-0.5 pl-2.5 pr-1 font-medium text-attention-text">
        Health: {HEALTH_FILTER_LABELS[filters.health]}
        <button type="button" aria-label={`Remove filter: ${HEALTH_FILTER_LABELS[filters.health]}`} onClick={() => setFilter("health", undefined)} className="grid size-9 pointer-coarse:size-11 place-items-center rounded-sm hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus-ring">
          <X size={12} aria-hidden="true" />
        </button>
      </span> : null}
      {resultLabel ? <span role="status" aria-live="polite">{resultLabel}</span> : null}
      {stale.length ? <span role="status">A filter in this address no longer applies, so it was left out.</span> : null}
      {hasFilters(filters) ? <button type="button" onClick={clear} className="ml-auto min-h-9 pointer-coarse:min-h-11 font-medium text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Clear filters</button> : null}
    </div> : null}
  </section>;
}
