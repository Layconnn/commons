"use client";

import { BadgeCheck, FileText, Search, Table2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { PAGE_LIST_FILTERS, PAGE_LIST_SORTS, type PageListFilter, type PageListItem, type PageListSort } from "@repo/validators/page";
import { timeAgo } from "@/components/activity/RecentActivity";
import { EmptyState, ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill, TableFrame, tableClasses } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useDebounced } from "@/hooks/useDebounced";
import { usePageActions, usePageList } from "@/hooks/usePage";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ACCESS_LABELS, BADGE_COPY, EMPTY_COPY, formatDay, pageTitleOrUntitled } from "@/lib/pages/labels";

import { NewPageMenu } from "./NewPageMenu";
import { pageError, pageHref } from "./pageUI";
import { TrashList } from "./TrashList";

// The pages browser (knowledge FRD, F2, F4, FR-8 to FR-10): every page the
// member can read, with icon, title, location, owner, last edit, access and
// verification; filters, sort and a title filter in the address bar; 50 at
// a time. Trash lists trashed pages with Restore and Delete forever.
// "?new=1" (Cmd-K's New page) creates a page and opens it. Live:
// page.changed refetches the list without reshuffling what you are reading.
const FILTER_LABELS: Record<PageListFilter, string> = {
  all: "All", mine: "Created by me", recent: "Recently edited", verified: "Verified", needsReview: "Needs review", templates: "Templates", trash: "Trash",
};
const SORT_LABELS: Record<PageListSort, string> = { lastEdited: "Last edited", title: "Title", created: "Created" };
const EMPTY: Record<PageListFilter, { title: string; description: string }> = {
  all: { title: "No pages yet", description: EMPTY_COPY.pages },
  mine: { title: "You haven’t created a page", description: "Pages you create, shared or private, show here." },
  recent: { title: "Nothing edited yet", description: "Pages show here once someone writes in them." },
  verified: { title: "No verified pages", description: "Owners can verify a page so readers know it’s current." },
  needsReview: { title: "Nothing needs review", description: "Pages whose verification ran out, or whose owner left, show here." },
  templates: { title: "No workspace templates", description: "Use Save as template in a page’s menu to add one." },
  trash: { title: "The trash is empty", description: "Pages you move to the trash stay here for 30 days." },
};

const selectClass = "min-h-9 rounded-[9px] border border-control-border bg-surface px-2.5 text-[0.8125rem] text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";

function Verification({ item }: { item: PageListItem }) {
  if (item.verification?.expired) return <StatusPill tone="attention">{BADGE_COPY.needsReview}</StatusPill>;
  if (item.verification) return <span className="inline-flex items-center gap-1 text-xs text-text-secondary"><BadgeCheck size={13} aria-hidden="true" className="text-status-decided" />Verified until {formatDay(item.verification.verifiedUntil)}</span>;
  if (!item.owner && item.access !== "PRIVATE" && !item.databaseId) return <StatusPill tone="attention">{BADGE_COPY.needsOwner}</StatusPill>;
  return <span className="text-xs text-text-muted">—</span>;
}

function PageRow({ item }: { item: PageListItem }) {
  const Icon = item.kind === "DATABASE" ? Table2 : FileText;
  const title = pageTitleOrUntitled(item.title);
  return <tr className={tableClasses.row}>
    <td className={`${tableClasses.td} min-w-0`}>
      <div className="flex min-w-0 items-start gap-2.5">
        <span aria-hidden="true" className="mt-px grid size-7 shrink-0 place-items-center rounded-lg bg-surface-active text-[0.9375rem]">{item.icon ?? <Icon size={14} className="text-text-muted" />}</span>
        <div className="min-w-0">
          <Link href={pageHref(item.workspaceId, item.id)} className={`block truncate font-medium hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring ${item.title.trim() ? "text-text-primary" : "italic text-text-secondary"}`}>{title}</Link>
          <p className="mt-0.5 truncate text-xs text-text-muted md:hidden">{[item.location ? `in ${item.location}` : null, ACCESS_LABELS[item.access], item.lastEditedAt ? `edited ${timeAgo(item.lastEditedAt)}` : null].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
    </td>
    <td className={`${tableClasses.td} hidden max-w-[14rem] truncate text-text-secondary md:table-cell`}>{item.location ?? <span className="text-text-muted">Top level</span>}</td>
    <td className={`${tableClasses.td} hidden text-text-secondary lg:table-cell`}>{item.owner?.label ?? <span className="text-text-muted">—</span>}</td>
    <td className={`${tableClasses.td} hidden whitespace-nowrap text-text-secondary md:table-cell`}>
      {item.lastEditedAt ? <><time dateTime={new Date(item.lastEditedAt).toISOString()}>{timeAgo(item.lastEditedAt)}</time>{item.lastEditedLabel ? <span className="block text-xs text-text-muted">by {item.lastEditedLabel}</span> : null}</>
        : <span className="text-text-muted">Not edited</span>}
    </td>
    <td className={`${tableClasses.td} hidden md:table-cell`}><StatusPill tone="neutral">{item.isTemplate ? BADGE_COPY.template : ACCESS_LABELS[item.access]}</StatusPill></td>
    <td className={`${tableClasses.td} hidden xl:table-cell`}><Verification item={item} /></td>
  </tr>;
}

// "?new=1": create a page at once and open it (Cmd-K's New page, F1).
function useCreateFromAddress(workspaceId: string, requested: boolean) {
  const router = useRouter();
  const { create } = usePageActions();
  const started = useRef(false);
  useEffect(() => {
    if (!requested || started.current) return;
    started.current = true;
    create.mutate({ workspaceId, private: false }, {
      onSuccess: ({ id }) => router.replace(`${pageHref(workspaceId, id)}?focus=title`),
      onError: () => router.replace(`/workspace/${workspaceId}/pages`),
    });
  }, [requested, workspaceId, create, router]);
  return create;
}

export function PagesBrowser({ workspaceId }: { workspaceId: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const searchId = useId();
  const workspace = useWorkspaceDetail(workspaceId);
  const filter = (PAGE_LIST_FILTERS as readonly string[]).includes(params.get("filter") ?? "") ? params.get("filter") as PageListFilter : "all";
  const sort = (PAGE_LIST_SORTS as readonly string[]).includes(params.get("sort") ?? "") ? params.get("sort") as PageListSort : "lastEdited";
  const [text, setText] = useState(params.get("q") ?? "");
  const query = useDebounced(text.trim(), 250);
  const list = usePageList(workspaceId, filter, sort, query);
  const creating = useCreateFromAddress(workspaceId, params.get("new") === "1");
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  };
  useEffect(() => {
    if ((params.get("q") ?? "") === query) return;
    update({ q: query || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const code = list.error?.data?.code;
  const filterLabel = FILTER_LABELS[filter];
  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow={workspace.data?.name ?? "Workspace"}
      title="Pages"
      meta={<span>Proposals, runbooks, meeting notes and specs your team writes together.</span>}
      actions={<NewPageMenu workspaceId={workspaceId} />}
    />
    {creating.isPending ? <p role="status" className="mt-4 text-sm text-text-secondary">Creating a page…</p> : null}
    {creating.error ? <p role="alert" className="mt-4 text-sm text-danger">{pageError(creating.error, "Could not create the page. Please try again.")}</p> : null}

    <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <SegmentedControl label="Filter pages" value={filter} onChange={(value) => update({ filter: value === "all" ? null : value })}
        options={PAGE_LIST_FILTERS.map((value) => ({ value, label: FILTER_LABELS[value] }))} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-[9px] border border-control-border bg-surface px-2.5 canopy-field-frame sm:w-64 sm:flex-none">
          <Search size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
          <label htmlFor={searchId} className="sr-only">Filter by title</label>
          <input id={searchId} type="search" value={text} onChange={(event) => setText(event.target.value)} placeholder="Filter by title" maxLength={200} autoComplete="off"
            className="canopy-inset min-h-8 w-full min-w-0 bg-transparent text-[0.8125rem] text-text-primary outline-none placeholder:text-text-muted" />
        </div>
        {filter !== "trash" && filter !== "recent" ? <label className="flex items-center gap-2 text-[0.8125rem] text-text-secondary">Sort
          <select value={sort} onChange={(event) => update({ sort: event.target.value === "lastEdited" ? null : event.target.value })} className={selectClass}>
            {PAGE_LIST_SORTS.map((value) => <option key={value} value={value}>{SORT_LABELS[value]}</option>)}
          </select>
        </label> : null}
      </div>
    </div>

    <section aria-label={`${filterLabel} pages`} className="mt-5">
      {list.isLoading && !list.data ? <div role="status" aria-label="Loading pages" className="overflow-hidden rounded-2xl border border-border-subtle bg-surface">
        {[1, 2, 3, 4].map((row) => <div key={row} aria-hidden="true" className="flex items-center gap-3 border-t border-border-subtle px-5 py-4 first:border-t-0">
          <span className="size-7 animate-pulse rounded-lg bg-surface-active" /><span className="h-4 w-1/3 animate-pulse rounded-sm bg-surface-active" />
        </div>)}
      </div> : null}
      {list.error && !list.data ? (code === "NOT_FOUND" || code === "FORBIDDEN"
        ? <EmptyState title="Workspace not found" description="You may have left this workspace, or the link is wrong." />
        : <ErrorState title="Could not load pages" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />) : null}

      {list.data && !items.length ? <div className="rounded-2xl border border-dashed border-border px-6 py-9">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><FileText size={18} /></span>
        <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">{query ? `No pages match “${query}”` : EMPTY[filter].title}</h2>
        <p className="mt-1 text-sm leading-6 text-text-secondary">{query ? "Try another word from the title." : EMPTY[filter].description}</p>
      </div> : null}

      {items.length && filter === "trash" ? <TrashList items={items} /> : null}
      {items.length && filter !== "trash" ? <>
        <p role="status" className="mb-2 text-xs text-text-muted">{items.length}{list.hasNextPage ? "+" : ""} {items.length === 1 ? "page" : "pages"}</p>
        <div className="canopy-rise overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
          <TableFrame label={`${filterLabel} pages`}>
            <table className={`${tableClasses.table} table-fixed`}>
              <thead>
                <tr>
                  <th scope="col" className={`${tableClasses.th} w-full md:w-[34%]`}>Title</th>
                  <th scope="col" className={`${tableClasses.th} hidden w-[16%] md:table-cell`}>Location</th>
                  <th scope="col" className={`${tableClasses.th} hidden w-[14%] lg:table-cell`}>Owner</th>
                  <th scope="col" className={`${tableClasses.th} hidden w-[16%] md:table-cell`}>Last edited</th>
                  <th scope="col" className={`${tableClasses.th} hidden w-[12%] md:table-cell`}>Access</th>
                  <th scope="col" className={`${tableClasses.th} hidden w-[18%] xl:table-cell`}>Verification</th>
                </tr>
              </thead>
              <tbody>{items.map((item) => <PageRow key={item.id} item={item} />)}</tbody>
            </table>
          </TableFrame>
        </div>
      </> : null}
      {list.hasNextPage ? <Button variant="secondary" className="mt-4" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading..." : "Load more"}</Button> : null}
    </section>
  </div>;
}
