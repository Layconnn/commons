"use client";

import { ArrowUp } from "lucide-react";

// "3 new events" above the audit log (H7 FR-31): new entries wait here
// instead of moving the list. Choosing it shows them at the top. One polite
// live region announces both the arrival and what was shown.
export function NewEventsNotice({ count, loading, announcement, onShow }: { count: number; loading: boolean; announcement: string; onShow: () => void }) {
  return <div aria-live="polite" className={count ? "sticky top-3 z-20 flex justify-center" : ""}>
    {count ? <button
      type="button"
      onClick={onShow}
      disabled={loading}
      className="canopy-pop inline-flex min-h-9 items-center gap-2 rounded-sm pointer-coarse:min-h-11 bg-brand-action px-4 text-sm font-medium text-on-brand-action shadow-float hover:bg-brand-action-hover disabled:cursor-wait"
    >
      <ArrowUp size={14} aria-hidden="true" />{newEventsLabel(count)}
    </button> : <span className="sr-only">{announcement}</span>}
  </div>;
}

export const newEventsLabel = (count: number) => `${count > 99 ? "99+" : count} new ${count === 1 ? "event" : "events"}`;
