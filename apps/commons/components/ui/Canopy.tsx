import type { HTMLAttributes, ReactNode } from "react";

// Small Canopy primitives (dashboard redesign PRD, FR-2): status pills, count
// badges, live dots, section labels, keyboard hints, cards and panels.

export type StatusTone = "proposal" | "decided" | "replaced" | "attention" | "neutral";

const pillTones: Record<StatusTone, string> = {
  proposal: "bg-status-proposal text-on-status-proposal",
  decided: "bg-status-decided text-on-status-decided",
  replaced: "bg-status-replaced text-on-status-replaced",
  attention: "bg-attention-soft text-attention-text",
  neutral: "bg-surface-active text-text-secondary",
};

export function StatusPill({ tone, children, className = "" }: { tone: StatusTone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-semibold ${pillTones[tone]} ${className}`}>{children}</span>;
}

// A number that needs attention (coral) or a quiet count. `label` names it for
// screen readers ("3 unread").
export function CountBadge({ count, tone = "attention", label }: { count: number; tone?: "attention" | "quiet"; label: string }) {
  if (count <= 0) return null;
  const shown = count > 99 ? "99+" : String(count);
  return <span aria-label={label} className={tone === "attention" ? "rounded-full bg-attention px-[7px] text-xs font-semibold text-on-attention" : "text-xs text-text-muted"}>{shown}</span>;
}

// A slowly pulsing dot for something live (recent activity). Decorative.
export function LiveDot({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`canopy-live inline-block size-[7px] shrink-0 rounded-full bg-live ${className}`} />;
}

// The small label above a section: sentence case, semibold.
export function SectionLabel({ as: Tag = "h2", children, className = "", id }: { as?: "h2" | "h3" | "p"; children: ReactNode; className?: string; id?: string }) {
  return <Tag id={id} className={`type-canopy-label m-0 ${className}`}>{children}</Tag>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-sm border border-border bg-surface-subtle px-1.5 font-sans text-xs text-text-secondary">{children}</kbd>;
}

// A solid surface with a hairline. `lift` moves it slightly and darkens its edge
// on hover (cards that open something).
export function Card({ lift = false, className = "", children, ...props }: HTMLAttributes<HTMLElement> & { lift?: boolean }) {
  return <section className={`rounded-sm border border-border bg-surface ${lift ? "canopy-lift" : ""} ${className}`} {...props}>{children}</section>;
}

// The context panel beside a page's main column. Stacks below it on narrow screens.
export function ContextPanel({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return <aside aria-label={label} className={`flex min-w-0 flex-col gap-7 border-border text-sm max-[1099px]:border-t max-[1099px]:pt-7 min-[1100px]:w-80 min-[1100px]:shrink-0 min-[1100px]:border-l min-[1100px]:pl-7 ${className}`}>{children}</aside>;
}

// Tables for tabular lists (decisions, members). The frame scrolls sideways on
// its own so the page never does; the classes keep every table alike.
export const tableClasses = {
  // The app lets any word break to fit; in a table that lets a column shrink to one letter.
  table: "w-full border-collapse text-sm wrap-break-word",
  th: "px-4 py-2.5 text-left text-xs font-semibold text-text-secondary",
  row: "canopy-row border-t border-border hover:bg-surface-hover",
  td: "px-4 py-3.5 align-top",
};

export function TableFrame({ label, children }: { label: string; children: ReactNode }) {
  return <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-focus-ring">{children}</div>;
}
