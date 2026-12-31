"use client";

import { Gavel } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { PageDecisionItem, PageMeta } from "@repo/validators/page";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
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

  return <section aria-labelledby="page-decisions-heading" className="min-w-0 border-t border-border-subtle pt-6">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="page-decisions-heading" className="type-canopy-label m-0">Decisions from this page</h2>
      {items.length ? <p className="text-xs text-text-muted">{decisionCountLine(items)}</p> : null}
    </div>
    {proposed ? <p role="status" className="mt-3 rounded-[10px] border-l-2 border-live bg-surface-subtle px-3.5 py-2.5 text-sm text-text-secondary">
      Proposal saved and embedded after the text. <Link href={`/workspace/${page.workspaceId}/decisions/${proposed}`} className="font-semibold text-brand-link underline">Open decision</Link>
    </p> : null}
    {decisions.isLoading ? <div className="py-4"><LoadingState label="Loading decisions…" /></div> : null}
    {decisions.error && !decisions.data && !unavailable ? <div className="py-4"><ErrorState title="Could not load decisions" onRetry={() => void decisions.refetch()} retrying={decisions.isFetching} /></div> : null}
    {decisions.data && !items.length ? <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">{EMPTY_COPY.decisions}</p> : null}
    {items.length ? <ul aria-label="Decisions from this page" className="mt-3 divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface">
      {items.map((item) => <PageDecisionRow key={item.decision.id} workspaceId={page.workspaceId} item={item} />)}
    </ul> : null}
    {dialog}
  </section>;
}

function PageDecisionRow({ workspaceId, item }: { workspaceId: string; item: PageDecisionItem }) {
  const { decision } = item;
  const progress = reviewProgress(decision.reviews);
  const how = item.sourced ? "Proposed here" : "Embedded";
  return <li className="flex min-w-0 flex-col gap-1.5 px-3.5 py-3 sm:flex-row sm:items-center sm:gap-3">
    <div className="flex min-w-0 flex-1 items-start gap-2.5">
      <Gavel size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
      <div className="min-w-0 flex-1">
        <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="block text-sm font-medium text-text-primary wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{decision.question}</Link>
        <p className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs text-text-muted">
          <span>{how}</span>
          <span>{decision.owner ? `Owner ${decision.owner.label}` : "No owner"}</span>
          {progress ? <span>{progress}</span> : null}
        </p>
      </div>
    </div>
    {decision.status ? <div className="pl-[25px] sm:pl-0"><DecisionStatus status={decision.status} /></div> : null}
  </li>;
}
