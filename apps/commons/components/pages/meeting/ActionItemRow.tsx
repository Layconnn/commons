"use client";

import { CalendarDays, FileText, UserRound } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import type { ActionItem } from "@repo/validators/meeting";
import { StatusPill } from "@/components/ui/Canopy";
import { dueLabel, dueState, localToday } from "@/lib/pages/meeting";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { meetingError, useTaskDone } from "./useMeeting";

// One action item (knowledge FRD, F14; FR-67 to FR-69): a Done checkbox that
// ticks the to-do in the page for everyone (when the viewer is its owner or
// an editor), its words, its owner ("No owner", "Former owner") and its due
// date. Shared by the meeting panel, My action items and a decision's
// Follow-ups; `page` adds a link to the page, `children` extra controls.

type Item = Omit<ActionItem, "dueOn" | "checkedAt"> & { dueOn: Date | string | null; checkedAt: Date | string | null };

export function ownerLabel(item: Pick<Item, "assignee">): string {
  if (!item.assignee) return "No owner";
  return item.assignee.member ? item.assignee.label : "Former owner";
}

export function OwnerChip({ item }: { item: Pick<Item, "assignee"> }) {
  const tone = item.assignee?.member ? "neutral" : "attention";
  return <StatusPill tone={tone} className="!px-1.5 text-[0.6875rem]">
    <UserRound size={11} aria-hidden="true" />
    <span className="sr-only">Owner: </span>{ownerLabel(item)}
  </StatusPill>;
}

export function DueChip({ due, today }: { due: Date | string | null; today: Date }) {
  const label = dueLabel(due, today);
  if (!label || !due) return null;
  const state = dueState(due, today);
  return <StatusPill tone={state === "overdue" || state === "today" ? "attention" : "neutral"} className="!px-1.5 text-[0.6875rem]">
    <CalendarDays size={11} aria-hidden="true" />
    <time dateTime={new Date(due).toISOString().slice(0, 10)}>{label}</time>
  </StatusPill>;
}

export function ActionItemRow({ item, page, children, today = localToday() }: { item: Item; page?: boolean; children?: ReactNode; today?: Date }) {
  const done = useTaskDone();
  const error = meetingError(done.error, "That didn't work. Please try again.");
  const words = item.text || "Untitled action item";
  const pageHref = `/workspace/${item.workspaceId}/pages/${item.pageId}#b-${item.blockId}`;
  // The box follows the click at once; the server's answer settles it.
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const checked = optimistic ?? item.checked;
  return <div className="flex min-w-0 items-start gap-3">
    <input
      type="checkbox"
      checked={checked}
      disabled={!item.can.tick || done.isPending}
      onChange={(event) => {
        const next = event.target.checked;
        setOptimistic(next);
        done.mutate({ taskId: item.id, done: next }, { onSettled: () => setOptimistic(null) });
      }}
      aria-label={`Done: ${words}`}
      title={item.can.tick ? undefined : "Only its owner and the page's editors can tick it."}
      className="mt-1 size-[1.125rem] shrink-0 cursor-pointer accent-[var(--color-brand-link)] disabled:cursor-not-allowed"
    />
    <div className="min-w-0 flex-1">
      <p className={`m-0 wrap-anywhere text-sm leading-6 ${item.checked ? "text-text-muted line-through" : "text-text-primary"}`}>{words}</p>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
        <OwnerChip item={item} />
        <DueChip due={item.dueOn} today={today} />
        {page ? <Link href={pageHref} className="inline-flex min-h-6 min-w-0 items-center gap-1 text-xs font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
          <FileText size={12} aria-hidden="true" /><span className="truncate">{pageTitleOrUntitled(item.pageTitle)}</span>
        </Link> : null}
      </div>
      {children}
      {error ? <p role="alert" className="m-0 mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  </div>;
}
