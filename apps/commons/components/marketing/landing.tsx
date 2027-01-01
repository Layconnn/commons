import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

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

// A forest green band (issue 307): full width and forest in light mode,
// invisible in dark mode. `top` runs it up behind the navbar (heroes).
export function Band({ top = false, children }: { top?: boolean; children: ReactNode }) {
  return <div data-band="" className={`mk-forest${top ? " mk-forest-top" : ""}`}>{children}</div>;
}

// A flat card. `compact` drops the icon tile for dense two-column grids;
// `kicker` is a small label above the title (for "Next" items). A grid of cards
// enters one after another: MotionRoot finds it by data-stagger-item.
export function Card({ icon: Icon, title, kicker, compact = false, children }: { icon: LucideIcon; title: string; kicker?: string; compact?: boolean; children: ReactNode }) {
  const card = "rounded-sm border border-[var(--mk-line)] bg-[var(--mk-card)]";
  if (compact) return <div data-stagger-item="" className={`${card} p-5`}>
    {kicker ? <span className="text-sm font-semibold text-[var(--mk-coral)]">{kicker}</span> : null}
    <h3 className={`${kicker ? "mt-2" : ""} mb-1.5 flex items-center gap-2 text-base font-semibold`}><Icon aria-hidden="true" size={17} strokeWidth={1.8} className="shrink-0 text-[var(--mk-accent)]" />{title}</h3>
    <p className="text-base leading-relaxed text-[var(--mk-muted)]">{children}</p>
  </div>;
  return <div data-stagger-item="" className={`${card} p-6`}>
    <Icon aria-hidden="true" size={22} strokeWidth={1.8} className="text-[var(--mk-accent)]" />
    <h3 className="mb-1.5 mt-3.5 text-lg font-semibold">{title}</h3>
    <p className="text-base leading-relaxed text-[var(--mk-muted)]">{children}</p>
  </div>;
}

export function Ticks({ items }: { items: string[] }) {
  return <ul className="mt-5 grid gap-2.5 text-base text-[var(--mk-muted)]">
    {items.map((item) => <li key={item} className="flex gap-2.5"><span aria-hidden="true" className="mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--mk-accent)_16%,transparent)] text-[var(--mk-accent)]"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m6 12 4 4 8-8" /></svg></span>{item}</li>)}
  </ul>;
}
