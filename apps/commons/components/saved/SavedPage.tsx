"use client";

import Link from "next/link";
import { BookOpen, CornerDownRight, FileText, MessageSquare } from "lucide-react";

import { buttonClasses } from "@/components/ui/Button";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useSavedList, useSetSaved } from "@/hooks/useSaved";

const TYPE = {
  DISCUSSION: { label: "Discussion", Icon: MessageSquare },
  REPLY: { label: "Reply", Icon: CornerDownRight },
  DECISION: { label: "Decision", Icon: BookOpen },
  // H4 slots (saved item types): knowledge rows replace their own placeholder with one line.
  PAGE: { label: "Page", Icon: FileText },
  // /H4 slots
} as const;

type Item = NonNullable<ReturnType<typeof useSavedList>["data"]>["pages"][number]["items"][number];

function SavedRow({ item }: { item: Item }) {
  const unsave = useSetSaved(item.workspace.id);
  const { label, Icon } = TYPE[item.type];
  return <li className="canopy-row flex min-w-0 items-start gap-5 border-t border-border py-5 first:border-t-0">
    <div className="min-w-0 flex-1">
      <p className="m-0 flex items-start gap-x-1.5 text-sm text-text-secondary"><Icon size={14} aria-hidden="true" className="mt-[0.2rem] shrink-0 text-text-muted" /><span className="min-w-0">{label} · {item.workspace.name} · saved <time dateTime={new Date(item.savedAt).toISOString()}>{timeAgo(item.savedAt)}</time></span></p>
      <Link href={item.href} className="mt-1 block wrap-anywhere type-card-title underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.type === "REPLY" ? `Reply in ${item.title}` : item.title}</Link>
      {item.excerpt ? <p className="m-0 mt-1.5 line-clamp-2 max-w-[72ch] wrap-anywhere text-text-secondary">{item.type === "REPLY" ? <><span className="font-medium">{item.by}:</span> {item.excerpt}</> : item.excerpt}</p> : null}
    </div>
    <button type="button" onClick={() => unsave.mutate({ workspaceId: item.workspace.id, ...item.target, saved: false })} disabled={unsave.isPending} aria-label={`Remove ${label.toLowerCase()} “${item.title}” from Saved`} className="min-h-9 pointer-coarse:min-h-11 shrink-0 rounded-sm px-2.5 text-sm font-semibold text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50">Remove</button>
  </li>;
}

// Everything the member saved, across their workspaces (FR-17).
export function SavedPage() {
  const saved = useSavedList();
  const items = saved.data?.pages.flatMap((page) => page.items) ?? [];
  return <div className="w-full min-w-0 pb-12">
    <header className="canopy-rise border-b border-border pb-7">
      <p className="type-canopy-label m-0">Just for you</p>
      <h1 className="type-canopy-title mt-2 text-[2.125rem] sm:text-[2.875rem]">Saved</h1>
      <p className="m-0 mt-4 max-w-[60ch] text-text-secondary">Discussions, replies, decisions and pages you saved to come back to. Only you can see this list.</p>
    </header>
    <div className="mt-2">
      {saved.isLoading ? <LoadingState label="Loading saved items..." /> : null}
      {saved.error && !saved.data ? <ErrorState title="Could not load saved items" onRetry={() => void saved.refetch()} retrying={saved.isFetching} /> : null}
      {saved.data && !items.length ? <div className="border-y border-border py-10">
        <h2 className="type-section-title m-0">Nothing saved yet</h2>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">Use Save on a discussion, a reply, a decision or a page to keep it here.</p>
      </div> : null}
      {items.length ? <ul aria-label="Saved items" className="canopy-rise m-0 list-none border-b border-border p-0">{items.map((item) => <SavedRow key={item.id} item={item} />)}</ul> : null}
      {saved.hasNextPage ? <button type="button" onClick={() => void saved.fetchNextPage()} disabled={saved.isFetchingNextPage} className={buttonClasses({ className: "mt-6" })}>{saved.isFetchingNextPage ? "Loading..." : "Load more"}</button> : null}
    </div>
  </div>;
}
