"use client";

import { FileText, RotateCcw, Table2, Trash2 } from "lucide-react";
import { useState } from "react";

import type { PageListItem } from "@repo/validators/page";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ActionModal } from "@/components/common/ActionModal";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { useAuth } from "@/hooks/useAuth";
import { usePageActions, usePageRights } from "@/hooks/usePage";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { TRASH_DAYS } from "@/lib/pages/limits";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { pageError } from "./pageUI";

// The trash (knowledge FRD, F4, FR-8, FR-9): pages someone trashed, with who
// and when. Restore puts a page and what went with it back where it was (or
// at the top level); Delete forever can't be undone. Pages are purged by the
// knowledge sweep 30 days after they were trashed. Live: page.changed.
export function TrashList({ workspaceId, items }: { workspaceId: string; items: PageListItem[] }) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId);
  const rights = usePageRights(items, user?.id, workspace.data?.viewerRole ?? null);
  const { restore, purge } = usePageActions();
  const [asking, setAsking] = useState<{ kind: "restore" | "purge"; item: PageListItem } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const close = () => { setAsking(null); restore.reset(); purge.reset(); };
  const done = (text: string) => { close(); setStatus(text); };
  const title = asking ? pageTitleOrUntitled(asking.item.title) : "";

  return <div className="space-y-3">
    <p className="text-sm text-text-muted">Pages in the trash are deleted forever after {TRASH_DAYS} days.</p>
    <p role="status" className="text-sm text-text-secondary empty:hidden">{status}</p>
    {items.length ? <DataTable
      label="Trash"
      rows={items}
      rowKey={(item) => item.id}
      rowName={(item) => pageTitleOrUntitled(item.title)}
      columns={[
        { key: "title", header: "Title", cell: (item) => <RowTitle icon={<PageIcon item={item} />}>{pageTitleOrUntitled(item.title)}</RowTitle> },
        { key: "location", header: "Was in", width: "w-44", from: "xl", cell: (item) => item.location ?? "Top level" },
        { key: "by", header: "Trashed by", width: "w-36", from: "sm", cell: (item) => item.archivedByLabel ?? "Someone" },
        { key: "when", header: "Trashed", width: "w-32", from: "lg", cell: (item) => item.archivedAt ? <time dateTime={new Date(item.archivedAt).toISOString()}>{timeAgo(item.archivedAt)}</time> : "Unknown" },
      ]}
      button={(item) => rights.get(item.id)?.canTrash ? { key: "restore", label: "Restore", icon: RotateCcw, onSelect: () => setAsking({ kind: "restore", item }) } : null}
      actions={(item) => rights.get(item.id)?.canManage ? [{ key: "purge", label: "Delete forever", icon: Trash2, danger: true, onSelect: () => setAsking({ kind: "purge", item }) }] : []}
    /> : null}
    {asking?.kind === "restore" ? <ActionModal title="Restore this page?" description={`“${title}” and what went to the trash with it go back where they were.`}
      confirmLabel="Restore" busyLabel="Restoring…" busy={restore.isPending} error={pageError(restore.error, "Could not restore the page. Please try again.")} onClose={close}
      onConfirm={() => restore.mutate({ pageId: asking.item.id }, { onSuccess: () => done(`Restored “${title}”.`) })} /> : null}
    {asking?.kind === "purge" ? <ActionModal title="Delete forever?" description={`“${title}” and the pages inside it, their history and comments will be deleted. This can’t be undone.`}
      confirmLabel="Delete forever" busyLabel="Deleting…" danger busy={purge.isPending} error={pageError(purge.error, "Could not delete the page. Please try again.")} onClose={close}
      onConfirm={() => purge.mutate({ pageId: asking.item.id }, { onSuccess: () => done(`Deleted “${title}” forever.`) })} /> : null}
  </div>;
}

// A page's own icon, or one for its kind.
export function PageIcon({ item }: { item: { icon: string | null; kind?: string } }) {
  const Icon = item.kind === "DATABASE" ? Table2 : FileText;
  return <span aria-hidden="true" className="grid size-7 place-items-center text-lg leading-none">{item.icon ?? <Icon size={15} />}</span>;
}
