import type { ReactNode } from "react";
import { Check, type LucideIcon } from "lucide-react";

// Shared pieces of the public pages (arch redesign FRD, FR-1 to FR-8): type
// styles, buttons, cards and tick lists.
export const display = "font-display font-medium leading-[1.04] tracking-[-0.025em] [font-variant-numeric:lining-nums] text-balance";
export const h2 = `${display} text-[clamp(2rem,3.8vw,3.375rem)]`;
export const sectionTitle = "font-display text-balance text-[clamp(32px,3.8vw,54px)] leading-[1.06] tracking-[-0.025em]";
export const eyebrow = "inline-block text-sm font-semibold text-[var(--mk-coral)]";
export const label = "text-sm font-semibold text-[var(--mk-faint)]";
// The page's column: the navbar, every section and the footer share its edges.
export const wrap = "mx-auto w-full max-w-[1760px] px-[22px] min-[800px]:px-[72px]";
// The keyboard ring, for boxes that scroll: the browser draws its own there.
export const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
export const underlined = "underline decoration-1 underline-offset-[5px] hover:decoration-2";
export const primary = "mk-press inline-flex min-h-12 items-center gap-2 rounded-sm bg-[var(--mk-ink)] px-5 text-base font-semibold text-[var(--mk-bg)]";
export const secondary = "mk-press inline-flex min-h-12 items-center rounded-sm border border-control-border bg-[var(--mk-card)] px-5 text-base font-semibold text-[var(--mk-ink)]";
// The main action on forest, which is the same in both themes.
export const creamButton = "mk-press inline-flex min-h-[54px] items-center rounded-sm bg-stone px-[22px] text-[17px] font-semibold text-on-mint hover:bg-plaque";

// A forest band, in both themes like the navbar. `top` runs it up behind the
// navbar (heroes); `flush` leaves its foot to what it holds.
export function Band({ top = false, flush = false, children }: { top?: boolean; flush?: boolean; children: ReactNode }) {
  return <div data-band="" className={`mk-forest${top ? " mk-forest-top" : ""}${flush ? " mk-forest-flush" : ""}`}>{children}</div>;
}

// One thing Commons does, under a line: no box (arch redesign FRD, FR-20).
// `compact` puts the icon beside the title, for dense grids; `kicker` is a small
// label above the title (for "Next" items). A grid of cards enters one after
// another: MotionRoot finds it by data-stagger-item.
export function Card({ icon: Icon, title, kicker, compact = false, children }: { icon: LucideIcon; title: string; kicker?: string; compact?: boolean; children: ReactNode }) {
  const card = "border-t border-[var(--mk-line)] pt-4";
  const name = "text-balance font-serif text-[1.3125rem] leading-[1.3]";
  const text = "mt-1.5 text-pretty text-[1.03125rem] leading-[1.5]";
  if (compact) return <div data-stagger-item="" className={card}>
    {kicker ? <span className={label}>{kicker}</span> : null}
    <h3 className={`${name} ${kicker ? "mt-1.5" : ""} flex items-start gap-2.5`}><Icon aria-hidden="true" size={19} strokeWidth={1.6} className="mt-[0.24em] shrink-0 text-[var(--mk-accent)]" />{title}</h3>
    <p className={text}>{children}</p>
  </div>;
  return <div data-stagger-item="" className={card}>
    <Icon aria-hidden="true" size={22} strokeWidth={1.8} className="text-[var(--mk-accent)]" />
    <h3 className={`${name} mt-3`}>{title}</h3>
    <p className={text}>{children}</p>
  </div>;
}

export function Ticks({ items }: { items: string[] }) {
  return <ul className="mt-6 border-b border-[var(--mk-line)] text-[1.0625rem] leading-[1.5]">
    {items.map((item) => <li key={item} className="flex gap-3 border-t border-[var(--mk-line)] py-3"><Check aria-hidden="true" size={19} strokeWidth={1.8} className="mt-[0.22em] shrink-0 text-[var(--mk-accent)]" />{item}</li>)}
  </ul>;
}
