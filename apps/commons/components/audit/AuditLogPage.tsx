"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import type { AuditEntry, AuditFilters } from "@repo/validators/enterprise";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { activeAuditFilters, auditFilters, parseAuditQuery, serializeAuditQuery, type AuditView } from "@/lib/enterprise/audit-filters";
import { trpc } from "@/lib/trpc/api-client";

import { AuditExportButton } from "./AuditExportButton";
import { AuditExports } from "./AuditExports";
import { AuditFilterBar } from "./AuditFilterBar";
import { AuditTable } from "./AuditTable";
import { NewEventsNotice, newEventsLabel } from "./NewEventsNotice";

// The audit log (H7 FRD, F5, FR-27 to FR-31): member activity and admin
// events as one timeline, newest first, 50 at a time, with filters in the
// address and an export of what they match. Live: every activity notice and
// audit.appended refetch audit.newCount, which shows "3 new events"; the
// open list never moves until the reader asks for them.

// Whether an entry was already there when the reader's list began at `head`
// ("<milliseconds>.<id>"), so a refetch never slips new rows in.
export function atOrBefore(entry: Pick<AuditEntry, "at" | "id">, head: string): boolean {
  const dot = head.indexOf(".");
  const time = Number(head.slice(0, dot));
  const at = new Date(entry.at).getTime();
  return at < time || (at === time && entry.id <= head.slice(dot + 1));
}

function Timeline({ workspaceId, filters, filtered, onPerson }: { workspaceId: string; filters: AuditFilters; filtered: boolean; onPerson: (personId: string) => (() => void) | undefined }) {
  const utils = trpc.useUtils();
  const input = { workspaceId, filters };
  const [head, setHead] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const region = useRef<HTMLDivElement>(null);
  // Coming back to a view reads it again, from its newest entry.
  const list = trpc.audit.list.useInfiniteQuery(input, { getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const firstHead = list.data?.pages[0]?.head ?? null;
  // The list begins where it was first read, and stays there.
  if (head === null && firstHead !== null) setHead(firstHead);
  const fresh = trpc.audit.newCount.useQuery({ ...input, since: head ?? "" }, { enabled: head !== null, staleTime: 0 });
  const count = fresh.data?.count ?? 0;
  const entries = (list.data?.pages.flatMap((page) => page.entries) ?? []).filter((entry) => head === null || atOrBefore(entry, head));

  const showNew = async () => {
    setShowing(true);
    // Back to the first page: the new entries are at its top.
    utils.audit.list.setInfiniteData(input, (data) => data && { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) });
    const result = await list.refetch();
    const next = result.data?.pages[0]?.head;
    if (next && !result.error) {
      setHead(next);
      setAnnouncement(`${newEventsLabel(count)} shown.`);
      region.current?.focus();
    }
    setShowing(false);
  };

  if (list.isLoading) return <LoadingState label="Loading the audit log…" />;
  if (list.error && !list.data) {
    const denied = ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(list.error.data?.code ?? "");
    return denied
      ? <EmptyState title="You don't have access to this page." description="Ask the workspace owner if you need it." />
      : <ErrorState title="Could not load the audit log" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  }

  return <>
    <NewEventsNotice count={count} loading={showing} announcement={announcement} onShow={() => void showNew()} />
    <div ref={region} role="region" aria-label="Audit log entries" tabIndex={-1} className="min-w-0 !outline-none">
      {entries.length
        ? <AuditTable entries={entries} onPerson={onPerson} />
        : <EmptyState title={filtered ? "Nothing matches these filters." : "No events yet."} description={filtered ? "Change or clear the filters to see more." : "Everything that changes in this workspace will show here."} />}
    </div>
    {list.error && list.data ? <ErrorState title="Could not load more entries" description="Please try again in a moment." onRetry={() => void (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())} retrying={list.isFetching} /> : null}
    {list.hasNextPage && entries.length ? <div className="flex justify-center">
      <Button onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>{list.isFetchingNextPage ? "Loading…" : "Show older entries"}</Button>
    </div> : null}
  </>;
}

export function AuditLogPage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const view = useMemo(() => parseAuditQuery(search), [search]);
  const query = serializeAuditQuery(view);
  const filters = useMemo(() => auditFilters(view), [view]);
  const options = trpc.audit.filterOptions.useQuery({ workspaceId }, { staleTime: 60_000 });
  const navigate = (next: AuditView) => {
    const address = serializeAuditQuery(next);
    router.replace(address ? `${pathname}?${address}` : pathname, { scroll: false });
  };

  return <div className="flex min-w-0 flex-col gap-5">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-[1_1_24rem]"><AuditFilterBar view={view} options={options.data} onChange={navigate} /></div>
      <AuditExportButton workspaceId={workspaceId} filters={filters} />
    </div>
    <AuditExports workspaceId={workspaceId} />
    {/* A new view starts its own list and count. */}
    <Timeline key={`${workspaceId}?${query}`} workspaceId={workspaceId} filters={filters} filtered={activeAuditFilters(view) > 0}
      onPerson={(personId) => view.people.length === 1 && view.people[0] === personId ? undefined : () => navigate({ ...view, people: [personId] })} />
  </div>;
}
