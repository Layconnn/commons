"use client";

import { FileText, Lock } from "lucide-react";
import Link from "next/link";

import { ErrorState } from "@/components/common/StateNotice";
import { pageTitleOrUntitled } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { PageLinkList } from "./Backlinks";
import { pageBlockHref } from "./decisionCopy";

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
    return <section aria-labelledby="decision-pages-heading" className="mt-8 border-t border-border-subtle pt-6">
      <h2 id="decision-pages-heading" className="type-canopy-label m-0">Pages</h2>
      <div className="py-4"><ErrorState title="Could not load pages" onRetry={() => void pages.refetch()} retrying={pages.isFetching} /></div>
    </section>;
  }
  if (!data || (!data.source && !data.sourceHidden && !data.mentionedIn.length)) return null;
  const count = (data.source ? 1 : 0) + data.mentionedIn.length;

  return <section aria-labelledby="decision-pages-heading" className="mt-8 border-t border-border-subtle pt-6">
    <h2 id="decision-pages-heading" className="type-canopy-label m-0">{count ? `Pages · ${count}` : "Pages"}</h2>
    {data.source || data.sourceHidden ? <div className="mt-3 min-w-0">
      <h3 className="text-xs font-medium text-text-muted">From</h3>
      {data.source
        ? <Link href={pageBlockHref(workspaceId, data.source.pageId, data.source.blockId)} className="mt-1.5 flex min-w-0 items-center gap-3 rounded-xl border border-border-subtle bg-surface px-3.5 py-3 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
          <span aria-hidden="true" className="inline-flex size-5 shrink-0 items-center justify-center text-[15px] leading-none text-text-muted">{data.source.icon ?? <FileText size={15} />}</span>
          <span className="min-w-0 flex-1 text-sm font-medium text-text-primary wrap-anywhere">{pageTitleOrUntitled(data.source.title)}</span>
        </Link>
        : <p className="mt-1.5 flex items-center gap-2 rounded-xl border border-dashed border-border px-3.5 py-3 text-sm text-text-secondary">
          <Lock size={15} aria-hidden="true" className="shrink-0 text-text-muted" /> From a private page
        </p>}
    </div> : null}
    {data.mentionedIn.length ? <div className="mt-4 min-w-0">
      <h3 className="text-xs font-medium text-text-muted">Mentioned in</h3>
      <PageLinkList workspaceId={workspaceId} items={data.mentionedIn} label="Pages mentioning this decision" />
    </div> : null}
  </section>;
}
