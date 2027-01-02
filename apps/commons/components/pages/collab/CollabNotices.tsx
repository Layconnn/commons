"use client";

import { Eye, RadioTower, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { PageMeta } from "@repo/validators/page";
import { useLiveStatus } from "@/components/live/LiveProvider";
import { ERROR_COPY } from "@/lib/pages/labels";
import { LIMITED_AFTER_MS } from "@/lib/pages/sync/live-transport";

import { usePresence } from "./presence";

// What changed about editing together, above the page body (knowledge FRD,
// FR-57, FR-58):
// - "Live editing is limited…" while there is no live driver, or the live
//   connection or the page channel has been down for a few seconds: changes
//   still save, and others' arrive by polling every 4 seconds; no cursors.
// - "You can now only read this page." when this member's edit access goes
//   while the page is open (page.changed refetches page.get; the editor
//   turns read-only from the same data, and the server refuses their sends).
// Losing access altogether closes the page (PageView). Both notices are
// polite status messages.
export type CollabNoticesProps = { page: PageMeta };

const noticeClasses = "flex items-start gap-2.5 rounded-sm border-l-2 px-3.5 py-2.5 text-sm leading-6 text-text-primary";

// Whether live editing is limited: off at once, or down for a while.
export function useLiveLimited(pageId: string): boolean {
  const status = useLiveStatus();
  const { limited: channelDown } = usePresence(pageId);
  const down = status !== "live" && status !== "off";
  const [stale, setStale] = useState(false);
  const [wasDown, setWasDown] = useState(down);
  // Each outage starts fresh.
  if (wasDown !== down) {
    setWasDown(down);
    setStale(false);
  }
  useEffect(() => {
    if (!down) return;
    const timer = setTimeout(() => setStale(true), LIMITED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [down]);
  return status === "off" || (down && stale) || channelDown;
}

export function CollabNotices({ page }: CollabNoticesProps) {
  const limited = useLiveLimited(page.id);
  const canEdit = page.viewer.canEdit && !page.archivedAt;
  const [couldEdit, setCouldEdit] = useState(canEdit);
  const [readOnlyNow, setReadOnlyNow] = useState(false);
  // Edit access went (or came back) while the page was open.
  if (couldEdit !== canEdit) {
    setCouldEdit(canEdit);
    setReadOnlyNow(!canEdit);
  }

  // Databases have no document to edit together.
  if (page.kind === "DATABASE") return null;
  // Archived pages say "In the trash" in the header instead.
  const showReadOnly = readOnlyNow && !page.archivedAt;

  return <div role="status" aria-live="polite" className="flex min-w-0 flex-col gap-2 empty:hidden [&:not(:empty)]:mb-4">
    {showReadOnly ? <p className={`${noticeClasses} border-attention bg-attention-soft`}>
      <Eye size={16} aria-hidden="true" className="mt-1 shrink-0 text-attention-text" />
      <span className="min-w-0 flex-1">{ERROR_COPY.readOnlyNow}</span>
      <button type="button" onClick={() => setReadOnlyNow(false)} aria-label="Dismiss" className="-my-1 -mr-2 grid size-9 pointer-coarse:size-11 shrink-0 place-items-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
        <X size={15} aria-hidden="true" />
      </button>
    </p> : null}
    {limited ? <p className={`${noticeClasses} border-callout-line bg-callout`}>
      <RadioTower size={16} aria-hidden="true" className="mt-1 shrink-0 text-text-secondary" />
      <span className="min-w-0 flex-1">{ERROR_COPY.limitedLive}</span>
    </p> : null}
  </div>;
}
