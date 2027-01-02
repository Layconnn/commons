"use client";

import { ArrowUpRight, Gavel } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { PageDecisionItem, PageMeta } from "@repo/validators/page";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { useDecisionRows } from "@/components/decision/useDecisionRows";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { EMPTY_COPY } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { decisionCountLine, reviewProgress } from "./decisionCopy";
import { PageProposeDialog } from "./PageProposeDialog";

// "Decisions from this page" (knowledge FRD, F7 step 4, FR-31): decisions
// proposed from the page and decisions embedded in it, each once, with
// status and owner; the header says "3 decisions · 1 decided". Live: decision
// changes and page.content refetch pageLink.decisionsFrom (lib/live/rules.ts).
// It also holds the proposal form opened by "Propose decision" (the address
// names the page), since both live under the page body.
export type PageDecisionsProps = { page: PageMeta };

export function PageDecisions({ page }: PageDecisionsProps) {
  const decisions = trpc.pageLink.decisionsFrom.useQuery({ pageId: page.id }, { retry: false, staleTime: 15_000 });
  const [proposed, setProposed] = useState<string | null>(null);
  const items = decisions.data ?? [];
  const unavailable = decisions.error?.data?.code === "SERVICE_UNAVAILABLE";
  // Databases hold no text to propose from; their section shows only when it has something.
  const hidden = page.isTemplate || unavailable || (page.kind === "DATABASE" && !items.length);
  const dialog = <PageProposeDialog page={page} onProposed={setProposed} />;
  if (hidden) return dialog;

  return <section aria-labelledby="page-decisions-heading" className="min-w-0 border-t border-border pt-7">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="page-decisions-heading" className="type-card-title m-0">Decisions from this page</h2>
      {items.length ? <p className="m-0 text-sm text-text-muted">{decisionCountLine(items)}</p> : null}
    </div>
    {proposed ? <p role="status" className="mt-3 rounded-sm border-l-2 border-live bg-surface-subtle px-3.5 py-2.5 text-sm text-text-secondary">
      Proposal saved and embedded after the text. <Link href={`/workspace/${page.workspaceId}/decisions/${proposed}`} className="font-semibold text-brand-link underline">Open decision</Link>
    </p> : null}
    {decisions.isLoading ? <div className="py-4"><LoadingState label="Loading decisions…" /></div> : null}
    {decisions.error && !decisions.data && !unavailable ? <div className="py-4"><ErrorState title="Could not load decisions" onRetry={() => void decisions.refetch()} retrying={decisions.isFetching} /></div> : null}
    {decisions.data && !items.length ? <p className="m-0 mt-2 max-w-[62ch] text-text-secondary">{EMPTY_COPY.decisions}</p> : null}
    {items.length ? <PageDecisionTable workspaceId={page.workspaceId} items={items} /> : null}
    {dialog}
  </section>;
}

function PageDecisionTable({ workspaceId, items }: { workspaceId: string; items: PageDecisionItem[] }) {
  const { actions, dialogs } = useDecisionRows(workspaceId);
  const href = (item: PageDecisionItem) => `/workspace/${workspaceId}/decisions/${item.decision.id}`;
  return <div className="mt-3">
    <DataTable
      label="Decisions from this page"
      rows={items}
      rowKey={(item) => item.decision.id}
      rowName={(item) => item.decision.question ?? "Decision"}
      columns={[
        { key: "question", header: "Decision", cell: (item) => <RowTitle icon={<Gavel size={15} aria-hidden="true" />}><RowLink href={href(item)}>{item.decision.question ?? "Decision"}</RowLink></RowTitle> },
        { key: "status", header: "Status", width: "w-24 @min-[30rem]:w-28", cell: (item) => item.decision.status ? <DecisionStatus status={item.decision.status} /> : "Unknown" },
        { key: "how", header: "How", width: "w-32", from: "lg", cell: (item) => item.sourced ? "Proposed here" : "Embedded" },
        { key: "owner", header: "Owner", width: "w-32", from: "lg", cell: (item) => item.decision.owner?.label ?? "No owner" },
        { key: "reviews", header: "Reviews", width: "w-36", from: "xl", cell: (item) => reviewProgress(item.decision.reviews) ?? "No reviewers" },
      ]}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: href(item) })}
      actions={(item) => actions(item.decision)}
    />
    {dialogs}
  </div>;
}
