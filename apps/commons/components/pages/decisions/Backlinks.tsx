"use client";

import { FileText } from "lucide-react";
import Link from "next/link";

import type { BacklinkItem, PageMeta } from "@repo/validators/page";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { EMPTY_COPY, pageTitleOrUntitled } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { pageBlockHref } from "./decisionCopy";

// "Linked from" (knowledge FRD, F8, FR-27): pages whose current content links
// to this one, each once with its icon, title and the linking block's text,
// only those the reader can read and not in the trash. Live: page.changed and
// page.content refetch pageLink.backlinks (lib/live/rules.ts), so a link
// written or removed in another page shows here within seconds.
export type BacklinksProps = { page: PageMeta };

export function Backlinks({ page }: BacklinksProps) {
  const backlinks = trpc.pageLink.backlinks.useQuery({ pageId: page.id }, { retry: false, staleTime: 15_000 });
  const items = backlinks.data ?? [];
  if (page.isTemplate || backlinks.error?.data?.code === "SERVICE_UNAVAILABLE") return null;

  return <section aria-labelledby="backlinks-heading" className="min-w-0 border-t border-border-subtle pt-6">
    <h2 id="backlinks-heading" className="type-canopy-label m-0">{items.length ? `Linked from · ${items.length}` : "Linked from"}</h2>
    {backlinks.isLoading ? <div className="py-4"><LoadingState label="Loading links…" /></div> : null}
    {backlinks.error && !backlinks.data ? <div className="py-4"><ErrorState title="Could not load links" onRetry={() => void backlinks.refetch()} retrying={backlinks.isFetching} /></div> : null}
    {backlinks.data && !items.length ? <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">{EMPTY_COPY.backlinks}</p> : null}
    {items.length ? <PageLinkList workspaceId={page.workspaceId} items={items} label="Pages linking here" /> : null}
  </section>;
}

// A list of pages with the block that links, shared with the decision record's "Mentioned in".
export function PageLinkList({ workspaceId, items, label }: { workspaceId: string; items: BacklinkItem[]; label: string }) {
  return <ul aria-label={label} className="mt-3 divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface">
    {items.map((item) => <li key={item.pageId} className="min-w-0">
      <Link href={pageBlockHref(workspaceId, item.pageId, item.blockId)} className="flex min-w-0 items-start gap-3 px-3.5 py-3 hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
        <span aria-hidden="true" className="mt-px inline-flex size-5 shrink-0 items-center justify-center text-[15px] leading-none text-text-muted">{item.icon ?? <FileText size={15} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-text-primary wrap-anywhere">{pageTitleOrUntitled(item.title)}</span>
          {item.snippet ? <span className="mt-0.5 line-clamp-2 block text-[0.8125rem] leading-5 text-text-secondary wrap-anywhere">{item.snippet}</span> : null}
        </span>
      </Link>
    </li>)}
  </ul>;
}
