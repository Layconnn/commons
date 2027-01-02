"use client";

import { ArrowUpRight, BellRing, BookmarkX, BookOpen, CornerDownRight, FileText, MessageSquare } from "lucide-react";
import { useState } from "react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { SaveDialog } from "@/components/common/useSaveAction";
import { RemindMeDialog } from "@/components/scheduling/RemindMeItem";
import { buttonClasses } from "@/components/ui/Button";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useSavedList } from "@/hooks/useSaved";

const TYPE = {
  DISCUSSION: { label: "Discussion", Icon: MessageSquare },
  REPLY: { label: "Reply", Icon: CornerDownRight },
  DECISION: { label: "Decision", Icon: BookOpen },
  // H4 slots (saved item types): knowledge rows replace their own placeholder with one line.
  PAGE: { label: "Page", Icon: FileText },
  // /H4 slots
} as const;

type Item = NonNullable<ReturnType<typeof useSavedList>["data"]>["pages"][number]["items"][number];

const nameOf = (item: Item) => item.type === "REPLY" ? `Reply in ${item.title}` : item.title;

function SavedTable({ items, say, copyAction }: { items: Item[] } & Pick<ReturnType<typeof useListNotice>, "say" | "copyAction">) {
  const [dialog, setDialog] = useState<{ kind: "remind" | "remove"; id: string } | null>(null);
  // Follows the list, so an item removed elsewhere closes its dialog.
  const current = dialog ? items.find((item) => item.id === dialog.id) : undefined;
  const close = () => setDialog(null);

  return <>
    <DataTable
      label="Saved items"
      rows={items}
      rowKey={(item) => item.id}
      rowName={nameOf}
      columns={[
        { key: "title", header: "Item", cell: (item) => {
          const { Icon } = TYPE[item.type];
          return <RowTitle icon={<Icon size={16} aria-hidden="true" />}><RowLink href={item.href}>{nameOf(item)}</RowLink></RowTitle>;
        } },
        { key: "type", header: "Type", width: "w-28", from: "sm", cell: (item) => TYPE[item.type].label },
        { key: "text", header: "Text", width: "w-72", from: "xl", cell: (item) => item.excerpt ? item.type === "REPLY" ? `${item.by}: ${item.excerpt}` : item.excerpt : "No text" },
        { key: "workspace", header: "Workspace", width: "w-36", from: "lg", cell: (item) => item.workspace.name },
        { key: "saved", header: "Saved", width: "w-32", from: "lg", cell: (item) => <time dateTime={new Date(item.savedAt).toISOString()}>{timeAgo(item.savedAt)}</time> },
      ]}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: item.href })}
      actions={(item) => [
        copyAction(item.href),
        // A page has no reminder of its own.
        ...("pageId" in item.target ? [] : [{ key: "remind", label: "Remind me", icon: BellRing, onSelect: () => setDialog({ kind: "remind", id: item.id }) }]),
        { key: "remove", label: "Remove from Saved", icon: BookmarkX, onSelect: () => setDialog({ kind: "remove", id: item.id }) },
      ]}
    />
    {current && dialog?.kind === "remind" && !("pageId" in current.target) ? <RemindMeDialog workspaceId={current.workspace.id} target={current.target} onClose={close} /> : null}
    {current && dialog?.kind === "remove" ? <SaveDialog workspaceId={current.workspace.id} target={current.target} name={nameOf(current)} saved onClose={close} onDone={() => say("Removed from Saved.")} /> : null}
  </>;
}

// Everything the member saved, across their workspaces (FR-17).
export function SavedPage() {
  const saved = useSavedList();
  const { say, copyAction, notice } = useListNotice();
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
      {items.length ? <div className="canopy-rise"><SavedTable items={items} say={say} copyAction={copyAction} /></div> : null}
      {saved.hasNextPage ? <button type="button" onClick={() => void saved.fetchNextPage()} disabled={saved.isFetchingNextPage} className={buttonClasses({ className: "mt-6" })}>{saved.isFetchingNextPage ? "Loading..." : "Load more"}</button> : null}
    </div>
    {notice}
  </div>;
}
