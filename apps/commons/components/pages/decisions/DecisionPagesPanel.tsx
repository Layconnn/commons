"use client";

import { Lock } from "lucide-react";

import { ErrorState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { trpc } from "@/lib/trpc/api-client";
import { PageLinkList } from "./Backlinks";

// A decision record's "Pages" (knowledge FRD, F7 step 5, FR-32): "From
// <page>" (the source, when the viewer can read it; "From a private page"
// otherwise) and "Mentioned in" (readable pages, not in the trash, that embed
// or link the decision). Nothing shows for a decision no page touches. Live:
// decision changes, page.changed and page.content refetch pageLink.forDecision
// (lib/live/rules.ts).
export type DecisionPagesPanelProps = { workspaceId: string; decisionId: string };

export function DecisionPagesPanel({ workspaceId, decisionId }: DecisionPagesPanelProps) {
  const pages = trpc.pageLink.forDecision.useQuery({ workspaceId, decisionId }, { retry: false, staleTime: 15_000 });
  const data = pages.data;
  if (pages.error && !data) {
    // The record itself says when the decision is gone; a missing service shows nothing.
    if (["SERVICE_UNAVAILABLE", "NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED"].includes(pages.error.data?.code ?? "")) return null;
    return <section aria-labelledby="decision-pages-heading" className="min-w-0">
      <h2 id="decision-pages-heading" className={recordHeading}>Pages</h2>
      <div className="py-4"><ErrorState title="Could not load pages" onRetry={() => void pages.refetch()} retrying={pages.isFetching} /></div>
    </section>;
  }
  if (!data || (!data.source && !data.sourceHidden && !data.mentionedIn.length)) return null;
  const count = (data.source ? 1 : 0) + data.mentionedIn.length;

  return <section aria-labelledby="decision-pages-heading" className="min-w-0">
    <h2 id="decision-pages-heading" className={recordHeading}>{count ? `Pages · ${count}` : "Pages"}</h2>
    {data.source || data.sourceHidden ? <div className="mt-3 min-w-0">
      <h3 className="text-xs text-text-secondary">From</h3>
      {data.source
        ? <PageLinkList workspaceId={workspaceId} items={[data.source]} label="Page this decision came from" />
        : <p className="mt-1.5 flex items-center gap-2 border-y border-border py-3.5 text-sm text-text-secondary">
          <Lock size={15} aria-hidden="true" className="shrink-0 text-text-muted" /> From a private page
        </p>}
    </div> : null}
    {data.mentionedIn.length ? <div className="mt-4 min-w-0">
      <h3 className="text-xs text-text-secondary">Mentioned in</h3>
      <PageLinkList workspaceId={workspaceId} items={data.mentionedIn} label="Pages mentioning this decision" />
    </div> : null}
  </section>;
}
