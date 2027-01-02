"use client";

import Link from "next/link";

import { useScheduledCount } from "@/hooks/useScheduling";

// The Scheduled pages' title and their two tabs (F11, F12): scheduled
// messages and reminders. Links, so each list has its own address.
export function ScheduledHeader({ current, description, action }: { current: "messages" | "reminders"; description: string; action?: React.ReactNode }) {
  const count = useScheduledCount();
  const tab = (active: boolean) => `inline-flex min-h-9 items-center gap-2 rounded-sm px-3 text-sm pointer-coarse:min-h-11 transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-focus-ring ${active ? "bg-surface-active font-semibold text-text-primary" : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"}`;
  const pending = count.data ? count.data.pending + count.data.failed : null;
  return <header className="canopy-rise border-b border-border pb-6">
    <p className="type-canopy-label m-0">Just for you</p>
    <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
      <h1 className="type-canopy-title text-[2.125rem] sm:text-[2.875rem]">{current === "messages" ? "Scheduled" : "Reminders"}</h1>
      {action}
    </div>
    <p className="mt-3 max-w-[66ch] text-text-secondary">{description}</p>
    <nav aria-label="Scheduled" className="-ml-3 mt-4 flex flex-wrap gap-1">
      <Link href="/scheduled" aria-current={current === "messages" ? "page" : undefined} className={tab(current === "messages")}>
        Messages{pending ? <><span aria-hidden="true" className="text-xs font-normal text-text-secondary">{pending}</span><span className="sr-only">, {pending} waiting</span></> : null}
      </Link>
      <Link href="/scheduled/reminders" aria-current={current === "reminders" ? "page" : undefined} className={tab(current === "reminders")}>Reminders</Link>
    </nav>
  </header>;
}
