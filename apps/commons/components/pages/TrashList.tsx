"use client";

import { FileText, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import type { PageListItem } from "@repo/validators/page";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { usePageActions } from "@/hooks/usePage";
import { TRASH_DAYS } from "@/lib/pages/limits";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { pageError } from "./pageUI";

// The trash (knowledge FRD, F4, FR-8, FR-9): pages someone trashed, with who
// and when. Restore puts a page and what went with it back where it was (or
// at the top level); Delete forever asks first. Pages are purged by the
// knowledge sweep 30 days after they were trashed. Live: page.changed.
export function TrashList({ items }: { items: PageListItem[] }) {
  const actions = usePageActions();
  const [confirming, setConfirming] = useState<PageListItem | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const error = pageError(actions.restore.error, "Could not restore the page. Please try again.");

  const restore = (item: PageListItem) => {
    actions.purge.reset();
    actions.restore.mutate({ pageId: item.id }, { onSuccess: () => setStatus(`Restored “${pageTitleOrUntitled(item.title)}”.`) });
  };
  const purge = (item: PageListItem) => {
    actions.restore.reset();
    actions.purge.mutate({ pageId: item.id }, {
      onSuccess: () => { setConfirming(null); setStatus(`Deleted “${pageTitleOrUntitled(item.title)}” forever.`); },
    });
  };

  return <div className="space-y-3">
    <p className="text-[0.8125rem] text-text-muted">Pages in the trash are deleted forever after {TRASH_DAYS} days.</p>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <p role="status" className="text-sm text-text-secondary empty:hidden">{status}</p>
    {items.length ? <ul aria-label="Trash" className="canopy-rise overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      {items.map((item) => {
        const title = pageTitleOrUntitled(item.title);
        return <li key={item.id} className="canopy-row flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border-subtle px-5 py-3.5 first:border-t-0">
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-active text-base">{item.icon ?? <FileText size={15} className="text-text-muted" />}</span>
          <div className="min-w-0 flex-[1_1_14rem]">
            <p className="truncate text-[0.9375rem] font-medium text-text-primary">{title}</p>
            <p className="mt-0.5 text-xs text-text-muted">
              Trashed by {item.archivedByLabel ?? "someone"}{item.archivedAt ? <> · <time dateTime={new Date(item.archivedAt).toISOString()}>{timeAgo(item.archivedAt)}</time></> : null}
              {item.location ? <> · was in {item.location}</> : null}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={actions.restore.isPending} onClick={() => restore(item)} aria-label={`Restore ${title}`}><RotateCcw size={14} aria-hidden="true" />Restore</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(item)} aria-label={`Delete ${title} forever`}><Trash2 size={14} aria-hidden="true" />Delete forever</Button>
          </div>
        </li>;
      })}
    </ul> : null}
    {confirming ? <Modal title="Delete forever?" description={`“${pageTitleOrUntitled(confirming.title)}” and the pages inside it, their history and comments will be deleted. This can’t be undone.`} onClose={() => { setConfirming(null); actions.purge.reset(); }} busy={actions.purge.isPending} initialFocus="[data-cancel]">
      {actions.purge.error ? <p role="alert" className="mb-3 text-sm text-danger">{pageError(actions.purge.error, "Could not delete the page.")}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" data-cancel onClick={() => { setConfirming(null); actions.purge.reset(); }} disabled={actions.purge.isPending}>Cancel</Button>
        <Button variant="danger" onClick={() => purge(confirming)} disabled={actions.purge.isPending}>{actions.purge.isPending ? "Deleting..." : "Delete forever"}</Button>
      </div>
    </Modal> : null}
  </div>;
}
