import type { PremiseAnswer, PublicPremisePage, PublicPremiseRow } from "@repo/validators/premise";
import Form from "next/form";
import Link from "next/link";

import { primary, sectionTitle, wrap } from "@/components/marketing/landing";
import { TextReveal } from "@/components/marketing/TextReveal";
import { PREMISES_NAME, premiseNumber, premisePath } from "@/lib/premises/name";
import { facts, standing, suggestUrl } from "@/lib/premises/register-words";
import { premiseDayText } from "@/lib/premises/words";

import { link, OpenData, SourceLink } from "./shared";

// /premises (Public Premises FR-2): what is published, searched and filtered in
// the address, so it works without JavaScript and can be shared. It never
// speaks of drafts.

export type RegisterView = { query: string; answer?: PremiseAnswer; after?: number };

const FILTERS = [
  { label: "All", param: undefined, answer: undefined },
  { label: "Still true", param: "holds", answer: "HOLDS" },
  { label: "No longer true", param: "no-longer", answer: "NO_LONGER" },
] as const;
const paramOf = (answer?: PremiseAnswer) => FILTERS.find((filter) => filter.answer === answer)?.param;

export function registerHref({ query, answer, after }: RegisterView): string {
  const params = new URLSearchParams();
  const param = paramOf(answer);
  if (query) params.set("q", query);
  if (param) params.set("answer", param);
  if (after) params.set("after", String(after));
  return params.size ? `/premises?${params}` : "/premises";
}

function Fact({ fact }: { fact: PublicPremiseRow }) {
  const gone = fact.answer === "NO_LONGER";
  return <li className="grid gap-x-8 gap-y-2 border-t border-[var(--mk-line)] py-6 min-[900px]:grid-cols-[90px_minmax(0,1fr)_minmax(0,300px)]">
    <p className="font-semibold">{premiseNumber(fact.number)}</p>
    <div className="min-w-0">
      <h3 className="font-display text-[25px] leading-[1.25] tracking-[-0.01em] wrap-anywhere">
        <Link href={premisePath(fact.number)} className={link}>{gone ? <s className="decoration-1">{fact.statement}</s> : fact.statement}</Link>
      </h3>
      <p className="mt-2 text-base text-[var(--mk-muted)]">Source: <SourceLink href={fact.sourceUrl}>{fact.sourceName}</SourceLink></p>
    </div>
    <div className="text-base">
      <p className={`font-semibold ${gone ? "text-attention-text" : "text-[var(--mk-accent)]"}`}>{standing(fact)}</p>
      <p className="mt-1 text-[var(--mk-muted)]">Confirmed by a person on {premiseDayText(fact.confirmedOn)}.</p>
    </div>
  </li>;
}

function Register({ page, total, view }: { page: PublicPremisePage; total: number; view: RegisterView }) {
  const filtered = Boolean(view.query || view.answer);
  const control = "min-h-12 rounded-sm border border-control-border bg-[var(--mk-card)] px-4 text-[17px]";
  return <section aria-labelledby="facts-title" className={`${wrap} pt-[clamp(56px,6vw,88px)]`}>
    <h2 id="facts-title" className={sectionTitle}>{facts(total)} published</h2>
    <div className="mt-8 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
      <Form action="/premises" scroll={false} role="search" className="flex w-full max-w-[640px] flex-wrap items-end gap-3">
        <label className="min-w-0 flex-[1_1_240px]">
          <span className="mb-2 block text-base font-semibold">Search by name or number</span>
          <input key={view.query} type="search" name="q" defaultValue={view.query} maxLength={100} className={`${control} w-full`} />
        </label>
        {view.answer ? <input type="hidden" name="answer" value={paramOf(view.answer)} /> : null}
        <button type="submit" className={primary}>Search</button>
      </Form>
      <nav aria-label="Filter by answer">
        <ul data-stagger="none" className="m-0 flex list-none flex-wrap gap-x-6 gap-y-1 p-0">
          {FILTERS.map((filter) => <li key={filter.label}>
            <Link href={registerHref({ query: view.query, answer: filter.answer })} scroll={false} aria-current={view.answer === filter.answer ? "true" : undefined}
              className={`flex min-h-12 items-center text-[17px] ${link} aria-[current=true]:font-semibold aria-[current=true]:decoration-[3px]`}>{filter.label}</Link>
          </li>)}
        </ul>
      </nav>
    </div>
    <p role="status" className="mt-8 min-h-7 text-[17px] text-[var(--mk-muted)]">{!filtered ? "" : page.total ? `${page.total} of ${facts(total)} match.` : "No published fact matches."}</p>
    {page.items.length
      ? <ul className="m-0 mt-4 list-none border-b border-[var(--mk-line)] p-0">{page.items.map((fact) => <Fact key={fact.number} fact={fact} />)}</ul>
      : <p className="mt-4"><Link href="/premises" scroll={false} className={link}>Show every fact</Link></p>}
    {page.nextCursor || view.after ? <nav aria-label="Pages" className="mt-6 flex flex-wrap gap-x-8 gap-y-2 text-[17px]">
      {view.after ? <Link href={registerHref({ ...view, after: undefined })} className={`flex min-h-11 items-center ${link}`}>Back to the first facts</Link> : null}
      {page.nextCursor ? <Link href={registerHref({ ...view, after: page.nextCursor })} className={`flex min-h-11 items-center ${link}`}>Next facts</Link> : null}
    </nav> : null}
  </section>;
}

const STEPS = [
  { title: "It starts with an official source", body: "A project’s own schedule, notice, package registry entry or license. Each fact links to it." },
  { title: "A person confirms it", body: "Someone reads the source before a fact is published, and again before its answer changes. The day they did is on its page." },
  { title: "Its number stays", body: "A number is never given to another statement. Every change stays on the page, and so does every correction." },
];

export function RegisterPage({ page, total, onlyGone, view }: { page: PublicPremisePage; total: number; onlyGone: boolean; view: RegisterView }) {
  return <div className="text-lg leading-[1.5]">
    <div className="-mt-2 bg-sidebar pt-2 text-stone">
      <section className={`${wrap} grid items-end gap-x-16 gap-y-8 pb-[clamp(48px,5vw,76px)] pt-[clamp(20px,2vw,30px)] min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]`}>
        <TextReveal as="h1" text={PREMISES_NAME} phrases={PREMISES_NAME.split(" ")} className="font-display text-[clamp(50px,8.3vw,120px)] leading-[.98] tracking-[-0.04em]" />
        <div className="max-w-[46ch] pb-3 text-xl">
          <p>Engineering decisions rest on facts: a version still gets fixes, a license still allows what you do. Here each fact has a number, its official source and a current answer. Anyone can read it and cite it.</p>
          {total && onlyGone ? <p className="mt-4 text-[17px] text-[var(--editorial-stage-muted)]">So far, every fact here is one that stopped being true.</p> : null}
        </div>
      </section>
    </div>

    {total
      ? <Register page={page} total={total} view={view} />
      : <section aria-labelledby="empty-title" className={`${wrap} pt-[clamp(56px,6vw,88px)]`}>
        <h2 id="empty-title" className={sectionTitle}>The first premises are being checked</h2>
        <p className="mt-5 max-w-[58ch]">Nothing is published yet. Each fact appears here once a person has read its source and confirmed it.</p>
      </section>}

    <section aria-labelledby="how-title" className={`${wrap} pt-[clamp(72px,8vw,120px)]`}>
      <h2 id="how-title" className={sectionTitle}>How a fact gets here</h2>
      <ol className="m-0 mt-10 grid list-none gap-x-12 gap-y-10 p-0 min-[800px]:grid-cols-3">
        {STEPS.map((step) => <li key={step.title} className="border-t-2 border-[var(--mk-ink)] pt-5">
          <h3 className="font-display text-[25px] leading-[1.25] tracking-[-0.01em]">{step.title}</h3>
          <p className="mt-3 text-[var(--mk-muted)]">{step.body}</p>
        </li>)}
      </ol>
    </section>

    <section aria-labelledby="open-title" className={`${wrap} pt-[clamp(72px,8vw,120px)]`}>
      <h2 id="open-title" className={sectionTitle}>Open to everyone</h2>
      <div className="mt-6 grid max-w-[64ch] gap-5">
        <OpenData />
        <p>Is an answer wrong, or a fact missing? <a href={suggestUrl()} rel="noopener" className={link}>Suggest a fact or a correction on GitHub</a>, with the source that says so.</p>
      </div>
    </section>
  </div>;
}
