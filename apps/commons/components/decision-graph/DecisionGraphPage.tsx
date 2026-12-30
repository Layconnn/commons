"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type KeyboardEvent } from "react";

import { DECISION_TYPE_LABELS, DECISION_TYPES, type DecisionFilters } from "@repo/validators/decision";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { useDecisionGraph } from "@/hooks/useDecisionLinks";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { hasFilters, parseFilters, serializeFilters } from "@/lib/decision-filters";
import { DecisionGraph } from "./DecisionGraph";
import { GraphList } from "./GraphList";
import { STATUS_TEXT, type GraphEdgeData, type GraphNodeData } from "./graphText";

// Decisions → Graph (signature depth FRD, F10, FR-31, FR-32, FR-34): the
// workspace's decisions and the links between them, with type and status
// filters kept in the address, a List tab with the same links as a table,
// and "Show all" past the 300 most recently updated. Full width (dashboard
// layout); live notices refresh the data (lib/live/rules.ts).

type Tab = "graph" | "list";
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [{ value: "graph", label: "Graph" }, { value: "list", label: "List" }];

const selectClass = "min-h-9 rounded-[9px] border border-control-border bg-surface px-2.5 text-[0.8125rem] text-text-primary";

export function DecisionGraphPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const filters = parseFilters(params, "GRAPH").filters;
  const [all, setAll] = useState(false);
  const [tab, setTab] = useState<Tab>("graph");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const workspace = useWorkspaceDetail(workspaceId);
  const graph = useDecisionGraph({ workspaceId, type: filters.type, status: filters.status, all });

  const update = (next: DecisionFilters) => {
    const query = serializeFilters(next, "GRAPH");
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[next]!.value);
    tabRefs.current[next]?.focus();
  };

  const denied = [workspace.error?.data?.code, graph.error?.data?.code].some((code) => code === "FORBIDDEN" || code === "UNAUTHORIZED" || code === "NOT_FOUND");
  if (denied) {
    return <div className="space-y-4"><ErrorState title="Decision access restricted" description="You may no longer have access to this workspace's decisions." /><Link href="/workspace" className="font-semibold text-brand-link">All workspaces</Link></div>;
  }

  const data = graph.data;
  const nodes: GraphNodeData[] = data?.nodes ?? [];
  const edges: GraphEdgeData[] = data?.edges ?? [];
  const filtered = hasFilters(filters);

  return <div className="min-w-0 max-w-none pb-8">
    <Link href={`/workspace/${workspaceId}/decisions`} className="mb-5 inline-flex min-h-9 items-center gap-2 text-sm font-medium text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"><ArrowLeft size={16} aria-hidden="true" /> Decisions list</Link>
    <PageIntro
      eyebrow={`${workspace.data?.name ?? "Workspace"} · Decisions`}
      title="Decision graph"
      meta={data ? <>
        <span>{data.truncated ? `${nodes.length} of ${data.total} decisions` : `${nodes.length} ${nodes.length === 1 ? "decision" : "decisions"}`}</span>
        <span aria-hidden="true">·</span>
        <span>{edges.length} {edges.length === 1 ? "link" : "links"}</span>
      </> : <span>How the workspace&apos;s decisions depend on, replace, conflict with and relate to each other.</span>}
    />

    <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
      <div role="tablist" aria-label="Show the graph as" className="inline-flex gap-1 rounded-[9px] bg-surface-active p-[3px]">
        {TABS.map((item, index) => <button key={item.value} ref={(element) => { tabRefs.current[index] = element; }} type="button" role="tab" id={`graph-tab-${item.value}`} aria-selected={tab === item.value} aria-controls={`graph-panel-${item.value}`} tabIndex={tab === item.value ? 0 : -1}
          onClick={() => setTab(item.value)} onKeyDown={(event) => onTabKey(event, index)}
          className={`min-h-8 rounded-[7px] px-3.5 text-[0.8125rem] transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-focus-ring ${tab === item.value ? "bg-surface font-medium text-text-primary shadow-[0_1px_2px_rgba(21,32,26,0.12)]" : "text-text-secondary hover:text-text-primary"}`}>{item.label}</button>)}
      </div>
      <div role="group" aria-label="Filters" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-text-secondary">Type
          <select value={filters.type ?? ""} onChange={(event) => update({ ...filters, type: (event.target.value || undefined) as DecisionFilters["type"] })} className={selectClass}>
            <option value="">All types</option>
            {DECISION_TYPES.map((type) => <option key={type} value={type}>{DECISION_TYPE_LABELS[type]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-text-secondary">Status
          <select value={filters.status ?? ""} onChange={(event) => update({ ...filters, status: (event.target.value || undefined) as DecisionFilters["status"] })} className={selectClass}>
            <option value="">Any status</option>
            {(["PROPOSED", "DECIDED", "SUPERSEDED"] as const).map((status) => <option key={status} value={status}>{STATUS_TEXT[status]}</option>)}
          </select>
        </label>
        {filtered ? <Button variant="ghost" onClick={() => update({})}>Clear filters</Button> : null}
      </div>
    </div>

    {data?.truncated ? <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-callout-line bg-callout px-4 py-3 text-sm text-text-secondary">
      <p className="m-0 flex-1">Showing the {nodes.length} most recently updated of {data.total} decisions.</p>
      {!all ? <Button variant="secondary" size="sm" onClick={() => setAll(true)}>Show all</Button> : null}
    </div> : null}

    <div className="mt-5">
      {graph.isLoading ? <div className="py-10"><LoadingState label="Loading the graph..." /></div> : null}
      {graph.error && !data ? <ErrorState title="Could not load the graph" onRetry={() => void graph.refetch()} retrying={graph.isFetching} /> : null}
      {data && !nodes.length ? <EmptyState title={filtered ? "No decisions match these filters." : "No decisions yet."} description={filtered ? "Clear the filters to see the whole graph." : "Proposals start from a discussion or a comment."} /> : null}
      {data && nodes.length ? <>
        {!edges.length ? <p className="mb-4 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-text-secondary">No links yet. Link a decision from its page to see how your reasoning connects.</p> : null}
        <div role="tabpanel" id="graph-panel-graph" aria-labelledby="graph-tab-graph" hidden={tab !== "graph"}>
          {tab === "graph" ? <DecisionGraph workspaceId={workspaceId} nodes={nodes} edges={edges} /> : null}
        </div>
        <div role="tabpanel" id="graph-panel-list" aria-labelledby="graph-tab-list" hidden={tab !== "list"}>
          {tab === "list" ? <GraphList workspaceId={workspaceId} nodes={nodes} edges={edges} /> : null}
        </div>
      </> : null}
      {graph.error && data ? <p role="alert" className="mt-3 text-sm text-danger">The graph could not be refreshed. It may be out of date.</p> : null}
    </div>
  </div>;
}
