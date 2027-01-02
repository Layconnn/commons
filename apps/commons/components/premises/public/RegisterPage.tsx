import type { PremiseAnswer, PublicPremiseFactPage, PublicPremiseFact } from "@repo/validators/premise";
import Form from "next/form";
import Link from "next/link";

import { primary, sectionTitle, wrap } from "@/components/marketing/landing";
import { PageHero } from "@/components/marketing/PublicPage";
import { PREMISES_NAME, premiseNumber, premisePath } from "@/lib/premises/name";
import { facts, standing, suggestUrl } from "@/lib/premises/register-words";
import { answerText, premiseDayText } from "@/lib/premises/words";

import { link, OpenData } from "./shared";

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

// One line a fact: what does not fit ends with an ellipsis and is in full on
// the fact's own page, which its name opens. Plain markup, no script.
const cell = "py-3.5 pr-6 text-left align-middle";
const cut = "block truncate";

function FactTable({ items }: { items: PublicPremiseFact[] }) {
  return <table aria-label="Published facts" className="m-0 mt-4 w-full table-fixed border-collapse border-b border-[var(--mk-line)] text-base">
    <thead className="text-[var(--mk-muted)]">
      <tr>
        <th scope="col" className={`${cell} hidden w-24 font-semibold min-[640px]:table-cell`}>Number</th>
        <th scope="col" className={`${cell} font-semibold`}>Fact</th>
        <th scope="col" className={`${cell} w-36 font-semibold max-[639px]:pr-0 min-[1000px]:w-[21rem]`}>Answer</th>
        <th scope="col" className={`${cell} hidden w-36 font-semibold min-[820px]:table-cell`}>Source</th>
        <th scope="col" className={`${cell} hidden w-56 font-semibold min-[1280px]:table-cell`}>Confirmed by a person</th>
        <th scope="col" className="hidden w-14 min-[640px]:table-cell"><span className="sr-only">Cite it</span></th>
      </tr>
    </thead>
    <tbody>{items.map((fact) => {
      const gone = fact.answer === "NO_LONGER";
      return <tr key={fact.number} className="h-14 border-t border-[var(--mk-line)]">
        <td className={`${cell} hidden min-[640px]:table-cell`}>{premiseNumber(fact.number)}</td>
        <th scope="row" className={`${cell} font-semibold`}>
          <Link href={premisePath(fact.number)} title={fact.statement} className={`${link} ${cut}`}>{gone ? <s className="decoration-1">{fact.statement}</s> : fact.statement}</Link>
        </th>
        <td className={`${cell} max-[639px]:pr-0`}>
          <span className={`font-semibold ${gone ? "text-attention-text" : "text-[var(--mk-accent)]"}`}>
            <span className={`${cut} min-[1000px]:hidden`}>{answerText(fact.answer)}</span>
            <span title={standing(fact)} className="hidden truncate min-[1000px]:block">{standing(fact)}</span>
          </span>
        </td>
        <td className={`${cell} hidden min-[820px]:table-cell`}><a href={fact.sourceUrl} rel="noopener" title={fact.sourceName} className={`${link} ${cut}`}>{fact.sourceName}</a></td>
        <td className={`${cell} hidden min-[1280px]:table-cell`}><span className={cut}>{premiseDayText(fact.confirmedOn)}</span></td>
        <td className="hidden py-3.5 text-right align-middle min-[640px]:table-cell"><Link href={`${premisePath(fact.number)}#cite-title`} className={link}>Cite<span className="sr-only"> {premiseNumber(fact.number)}</span></Link></td>
      </tr>;
    })}</tbody>
  </table>;
}

function Register({ page, total, view }: { page: PublicPremiseFactPage; total: number; view: RegisterView }) {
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
      ? <FactTable items={page.items} />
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

export function RegisterPage({ page, total, onlyGone, view }: { page: PublicPremiseFactPage; total: number; onlyGone: boolean; view: RegisterView }) {
  return <div className="text-lg leading-[1.5]">
    <PageHero title={PREMISES_NAME} phrases={PREMISES_NAME.split(" ")}>
      <p>Engineering decisions rest on facts: a version still gets fixes, a license still allows what you do. Here each fact has a number, its official source and a current answer. Anyone can read it and cite it.</p>
      {total && onlyGone ? <p className="text-[17px] text-[var(--mk-muted)]">So far, every fact here is one that stopped being true.</p> : null}
    </PageHero>

    {total
      ? <Register page={page} total={total} view={view} />
      : <section aria-labelledby="empty-title" className={`${wrap} pt-[clamp(56px,6vw,88px)]`}>
        <h2 id="empty-title" className={sectionTitle}>The first premises are being checked</h2>
        <p className="mt-5 max-w-[58ch]">Nothing is published yet. Each fact appears here once a person has read its source and confirmed it.</p>
      </section>}

    <section aria-labelledby="how-title" className={`${wrap} pt-[clamp(72px,8vw,120px)]`}>
      <h2 id="how-title" className={sectionTitle}>How a fact gets here</h2>
      <ol className="m-0 mt-10 grid list-none gap-x-12 gap-y-8 p-0 min-[1100px]:grid-cols-3">
        {STEPS.map((step) => <li key={step.title} className="grid content-start gap-x-12 gap-y-3 border-t-2 border-[var(--mk-ink)] pt-5 min-[700px]:max-[1099px]:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <h3 className="text-balance font-display text-[25px] leading-[1.25] tracking-[-0.01em]">{step.title}</h3>
          <p className="text-pretty text-[var(--mk-muted)]">{step.body}</p>
        </li>)}
      </ol>
    </section>

    <section aria-labelledby="open-title" className={`${wrap} pt-[clamp(72px,8vw,120px)]`}>
      <h2 id="open-title" className={sectionTitle}>Open to everyone</h2>
      <div className="mt-6 grid max-w-[64ch] gap-5 text-pretty">
        <OpenData />
        <p>Is an answer wrong, or a fact missing? <a href={suggestUrl()} rel="noopener" className={link}>Suggest a fact or a correction on GitHub</a>, with the source that says so.</p>
      </div>
    </section>
  </div>;
}
