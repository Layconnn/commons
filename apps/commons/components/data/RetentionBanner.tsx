"use client";

import { CalendarClock } from "lucide-react";
import { useEffect, useState } from "react";

import { useDataControls } from "@/hooks/useDataControls";
import { pendingStart, retentionLabel } from "@/lib/enterprise/retention";

const dayFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "long" });
export const retentionDay = (date: Date) => dayFormat.format(date);

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// The time, moving on when `at` passes, so a notice left open ends by itself.
// An `at` already past moves it on at once: the page may have been open longer.
function useNowUntil(at: Date | string | null | undefined): Date {
  const [now, setNow] = useState(() => new Date());
  const time = at ? new Date(at).getTime() : null;
  useEffect(() => {
    if (time === null) return;
    const timer = setTimeout(() => setNow(new Date()), Math.min(Math.max(time - Date.now(), 0), MAX_TIMEOUT_MS));
    return () => clearTimeout(timer);
  }, [time]);
  return now;
}

// Tells managers that old messages are about to be deleted, for the 7 days
// before the first time (H7 FRD, F11, FR-70). Live: data.changed.
export function RetentionBanner({ workspaceId, className = "" }: { workspaceId: string; className?: string }) {
  const { data } = useDataControls(workspaceId);
  const now = useNowUntil(data?.retentionStartsAt);
  const starts = data ? pendingStart(data, now) : null;
  return <div role="status" className={starts ? `flex min-w-0 items-start gap-3 rounded-sm border border-callout-line bg-callout px-4 py-3 ${className}` : "sr-only"}>
    {starts ? <>
      <CalendarClock size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-text-secondary" />
      <p className="m-0 min-w-0 text-sm leading-6 text-text-primary">
        Messages older than {retentionLabel(data!.messageRetentionDays)} will be deleted from <time dateTime={starts.toISOString()} className="font-semibold">{retentionDay(starts)}</time>. Decisions, discussions, pages and tasks are never deleted by retention.
      </p>
    </> : null}
  </div>;
}
