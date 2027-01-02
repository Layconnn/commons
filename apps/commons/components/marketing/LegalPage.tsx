import type { ReactNode } from "react";

import { wrap } from "@/components/marketing/landing";
import { PageHero } from "@/components/marketing/PublicPage";

// A readable legal page: title, last-updated date, an on-page contents list
// and numbered sections (landing pages PRD, FR-10).
export type LegalSection = { id: string; title: string; body: ReactNode };

export function LegalPage({ title, phrases, updated, intro, sections }: { title: string; phrases: string[]; updated: string; intro: ReactNode; sections: LegalSection[] }) {
  return <div className="text-lg leading-[1.55]">
    <PageHero title={title} phrases={phrases} foot={null}>
      <div>{intro}</div>
      <p className="text-[1.03125rem] text-[var(--mk-muted)]">Last updated <time dateTime={updated}>{new Date(`${updated}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time></p>
    </PageHero>
    <div className={`${wrap} grid gap-x-16 gap-y-12 pt-[clamp(44px,5vw,80px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]`}>
      <nav aria-label="Contents" className="lg:sticky lg:top-28 lg:self-start">
        <ol className="border-b-2 border-t-2 border-text-primary text-[1.03125rem]">
          {sections.map((section, index) => <li key={section.id} className={index ? "border-t border-border" : ""}><a href={`#${section.id}`} className="flex min-h-11 items-center gap-3 py-2 decoration-1 underline-offset-[5px] hover:underline"><span className="w-5 shrink-0 font-semibold">{index + 1}.</span>{section.title}</a></li>)}
        </ol>
      </nav>
      <div className="grid max-w-[72ch] gap-12">
        {sections.map((section, index) => <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="scroll-mt-28">
          <h2 id={`${section.id}-title`} className="text-balance font-serif text-[clamp(25px,2.1vw,30px)] leading-[1.25]">{index + 1}. {section.title}</h2>
          <div className="mt-4 grid gap-4 text-pretty [&_a]:underline [&_a]:decoration-1 [&_a]:underline-offset-[5px] [&_a:hover]:decoration-2 [&_li+li]:mt-2 [&_li]:ml-5 [&_li]:list-disc [&_strong]:font-semibold">{section.body}</div>
        </section>)}
      </div>
    </div>
  </div>;
}
