import type { ReactNode } from "react";

import { Viaduct } from "@/components/arches";
import { Band, label, sectionTitle, wrap } from "@/components/marketing/landing";
import { TextReveal } from "@/components/marketing/TextReveal";

// The parts every public page is built from, so they all read like Home (arch
// redesign FRD, FR-20): a forest hero that stands on the bridge, openings with
// the title on the left and a few words on the right, and a closing call that
// runs into the footer.

/** The room above and below a section. */
export const room = "py-[clamp(52px,6vw,96px)]";

/** `phrases` are the title in the pieces it arrives in. `foot` replaces the bridge; null leaves it out. */
export function PageHero({ title, phrases, children, below, foot }: { title: string; phrases: string[]; children: ReactNode; below?: ReactNode; foot?: ReactNode }) {
  return <Band top flush>
    <section className={`${wrap} pb-[clamp(36px,3.6vw,56px)] pt-[clamp(20px,2.4vw,38px)]`}>
      <div className="grid items-end gap-x-16 gap-y-8 min-[900px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <TextReveal as="h1" text={title} phrases={phrases} className="text-balance font-display text-[clamp(44px,6.4vw,96px)] leading-[1.02] tracking-[-0.035em]" />
        <div className="grid max-w-[46ch] gap-4 pb-2 text-pretty text-xl leading-[1.5]">{children}</div>
      </div>
      {below}
    </section>
    {foot === undefined ? <Viaduct /> : foot}
  </Band>;
}

/** A section's title on the left and a few lines on the right, level at the foot. */
export function Opening({ id, name, title, children }: { id: string; name?: string; title: string; children?: ReactNode }) {
  return <div className="grid items-end gap-x-16 gap-y-6 min-[900px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <div>
      {name ? <p className={`${label} mb-3`}>{name}</p> : null}
      <h2 id={id} className={sectionTitle}>{title}</h2>
    </div>
    {children ? <p className="max-w-[46ch] text-pretty text-[19px]">{children}</p> : null}
  </div>;
}

/** The last thing on a page. The footer joins on to it. `joined`: a forest section is right above. */
export function Closing({ id = "start-title", joined = false, title, text, children }: { id?: string; joined?: boolean; title: string; text?: ReactNode; children: ReactNode }) {
  return <div data-closing="" className="bg-sidebar text-lg leading-[1.5] text-stone">
    <section aria-labelledby={id} className={wrap}><div className={`flex flex-wrap items-center justify-between gap-x-12 gap-y-6 ${joined ? "border-t border-reveal py-9" : "py-[clamp(48px,5vw,72px)]"}`}>
      <div>
        <h2 id={id} className="text-balance font-serif text-[26px] leading-[1.3]">{title}</h2>
        {text ? <p className="mt-2 max-w-[60ch] text-[var(--editorial-stage-muted)]">{text}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-7 gap-y-4">{children}</div>
    </div></section>
  </div>;
}
