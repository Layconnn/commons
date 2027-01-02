"use client";

import { ArrowUpRight } from "lucide-react";

import type { BacklinkItem, PageMeta } from "@repo/validators/page";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { useSaveAction } from "@/components/common/useSaveAction";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { EMPTY_COPY, pageTitleOrUntitled } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { PageIcon } from "../TrashList";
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

  return <section aria-labelledby="backlinks-heading" className="min-w-0 border-t border-border pt-7">
    <h2 id="backlinks-heading" className="type-card-title m-0">{items.length ? `Linked from · ${items.length}` : "Linked from"}</h2>
    {backlinks.isLoading ? <div className="py-4"><LoadingState label="Loading links…" /></div> : null}
    {backlinks.error && !backlinks.data ? <div className="py-4"><ErrorState title="Could not load links" onRetry={() => void backlinks.refetch()} retrying={backlinks.isFetching} /></div> : null}
    {backlinks.data && !items.length ? <p className="m-0 mt-2 max-w-[62ch] text-text-secondary">{EMPTY_COPY.backlinks}</p> : null}
    {items.length ? <PageLinkList workspaceId={page.workspaceId} items={items} label="Pages linking here" /> : null}
  </section>;
}

// Pages with the block that links, one row each, shared with the decision
// record's "Mentioned in" and "From".
export function PageLinkList({ workspaceId, items, label }: { workspaceId: string; items: Array<Omit<BacklinkItem, "snippet" | "blockId"> & { snippet?: string; blockId: string | null }>; label: string }) {
  const { saveAction, saveDialog } = useSaveAction(workspaceId);
  const { copyAction, notice } = useListNotice();
  const hasText = items.some((item) => item.snippet);
  return <div className="mt-3">
    <DataTable
      label={label}
      rows={items}
      rowKey={(item) => item.pageId}
      rowName={(item) => pageTitleOrUntitled(item.title)}
      details={hasText}
      columns={[
        { key: "title", header: "Page", cell: (item) => <RowTitle icon={<PageIcon item={item} />}><RowLink href={pageBlockHref(workspaceId, item.pageId, item.blockId)}>{pageTitleOrUntitled(item.title)}</RowLink></RowTitle> },
        ...(hasText ? [{ key: "text", header: "Text", width: "w-[42%]", from: "sm" as const, cell: (item: { snippet?: string }) => item.snippet || "No text" }] : []),
      ]}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: pageBlockHref(workspaceId, item.pageId, item.blockId) })}
      actions={(item) => [
        copyAction(pageBlockHref(workspaceId, item.pageId, item.blockId)),
        ...saveAction({ pageId: item.pageId }, pageTitleOrUntitled(item.title)),
      ]}
    />
    {saveDialog}
    {notice}
  </div>;
}
