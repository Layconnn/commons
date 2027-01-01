import type { PublicPremiseFact } from "@repo/validators/premise";
import Link from "next/link";

import { underlined, wrap } from "@/components/marketing/landing";
import { Opening } from "@/components/marketing/PublicPage";
import { SourceLink } from "@/components/premises/public/shared";
import { PREMISES_NAME, premiseNumber, premisePath } from "@/lib/premises/name";
import { premiseDayText } from "@/lib/premises/words";

// The second premise section of the landing page (arch redesign TDD, "The
// premise sections"): the first facts of the real register, on mint in both
// themes. The filters are radio buttons and CSS, so they work without
// JavaScript and add none.

const SHOWN = 6;
const LICENSE_FACT = 31;

const FILTERS = [
  { value: "all", label: "All", fits: () => true, hide: "group-has-[[value=all]:checked]/register:hidden" },
  { value: "holds", label: "Still true", fits: (fact: PublicPremiseFact) => fact.answer === "HOLDS", hide: "group-has-[[value=holds]:checked]/register:hidden" },
  { value: "no-longer", label: "No longer true", fits: (fact: PublicPremiseFact) => fact.answer === "NO_LONGER", hide: "group-has-[[value=no-longer]:checked]/register:hidden" },
] as const;

// "Is it true today?" in words. A fact that holds says when a person last read
// its source, because nothing reads it again by itself yet.
export function today({ answer, changedOn, seenOn, confirmedOn }: PublicPremiseFact): string {
  if (answer === "HOLDS") return `Yes, confirmed on ${premiseDayText(confirmedOn)}`;
  if (changedOn) return `Not since ${premiseDayText(changedOn)}`;
  return seenOn ? `No, seen on ${premiseDayText(seenOn)}` : "No";
}

// Under 900 px a row is a grid of three columns with the source below. The roles
// keep it a table for screen readers, which some browsers forget for a grid.
const row = "max-[899px]:grid max-[899px]:grid-cols-[20%_45%_35%]";
const head = "py-3.5 pr-2 text-left text-[15px] font-semibold min-[900px]:pr-4";
const cell = "py-4 pr-2 text-left align-middle min-[900px]:pr-4";

function Register({ facts }: { facts: PublicPremiseFact[] }) {
  const lists = FILTERS.map((filter) => new Set(facts.filter(filter.fits).slice(0, SHOWN)));
  const both = lists.every((list) => list.size);
  const rows = both ? facts.filter((fact) => lists.some((list) => list.has(fact))) : facts.slice(0, SHOWN);
  return <div className="group/register">
    {both ? <fieldset className="m-0 flex flex-wrap gap-x-[26px] gap-y-2 border-0 p-0 pb-3.5">
      <legend className="sr-only">Filter the register</legend>
      {FILTERS.map(({ value, label }) => <label key={value} className="relative flex min-h-11 cursor-pointer items-center border-b-[3px] border-transparent has-checked:border-on-mint has-checked:font-semibold has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-on-mint">
        <input type="radio" name="register" value={value} defaultChecked={value === "all"} className="sr-only" />{label}
      </label>)}
    </fieldset> : null}
    <div className="overflow-clip border-y-2 border-on-mint">
      <table role="table" aria-labelledby="register-title" className="-mb-px w-full border-collapse max-[899px]:block min-[900px]:table-fixed">
        <thead role="rowgroup" className="max-[899px]:block">
          <tr role="row" className={`border-b border-on-mint ${row}`}>
            <th role="columnheader" scope="col" className={`${head} w-[12%] max-[899px]:w-auto`}>Number</th>
            <th role="columnheader" scope="col" className={`${head} w-[40%] max-[899px]:w-auto`}>Premise</th>
            <th role="columnheader" scope="col" className={`${head} w-[24%] max-[899px]:w-auto`}>Is it true today?</th>
            <th role="columnheader" scope="col" className={`${head} w-[24%] max-[899px]:sr-only`}>Source</th>
          </tr>
        </thead>
        <tbody role="rowgroup" data-stagger="" className="max-[899px]:block">
          {rows.map((fact) => <tr key={fact.number} role="row" className={`border-b border-on-mint/35 ${row} ${both ? FILTERS.filter((_, index) => !lists[index]!.has(fact)).map(({ hide }) => hide).join(" ") : ""}`}>
            <td role="cell" className={`${cell} tabular-nums max-[699px]:text-[15px]`}><Link href={premisePath(fact.number)} className={`${underlined} -my-2.5 inline-flex min-h-11 items-center`}>{premiseNumber(fact.number)}</Link></td>
            <th role="rowheader" scope="row" className={`${cell} font-serif text-[22px] leading-[1.25] tracking-normal wrap-anywhere max-[699px]:text-[18px]`}>{fact.answer === "NO_LONGER" ? <s className="decoration-2">{fact.statement}</s> : fact.statement}</th>
            <td role="cell" className={`${cell} font-semibold max-[699px]:text-[15px] min-[700px]:max-[899px]:row-span-2 ${fact.answer === "NO_LONGER" ? "text-gone-on-mint" : ""}`}>{today(fact)}</td>
            <td role="cell" className={`${cell} max-[899px]:col-start-2 max-[699px]:col-end-4 max-[899px]:-mt-2 max-[899px]:pt-0 max-[899px]:text-base min-[900px]:pr-0`}><span className="min-[900px]:hidden">Source: </span><SourceLink href={fact.sourceUrl}>{fact.sourceName}</SourceLink></td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

// The comment names a fact that is published, and so can be looked up.
function Code({ facts }: { facts: PublicPremiseFact[] }) {
  const redis = facts.find((fact) => fact.number === LICENSE_FACT);
  const fact = redis ?? facts[0]!;
  const number = <Link href={premisePath(fact.number)} className={underlined}>{premiseNumber(fact.number)}</Link>;
  return <pre className="m-0 rounded-sm bg-sidebar px-[22px] py-7 text-[17px] leading-[1.65] whitespace-pre-wrap text-stone [font-family:var(--font-courier-prime),'Courier_New',monospace] wrap-anywhere min-[800px]:px-[30px]">
    {redis
      ? <><span className="text-mint">{"// Sessions live in Redis while "}{number}{" holds."}</span>{"\nexport const sessions = createClient({\n  url: process.env.REDIS_URL,\n});"}</>
      : <span className="text-mint">{"// Rests on "}{number}{`: ${fact.statement}.`}</span>}
  </pre>;
}

/** Give it published facts only, and at least one. */
export function SharedReasons({ facts }: { facts: PublicPremiseFact[] }) {
  return <div className="on-mint bg-mint text-on-mint">
    <section id="register" aria-labelledby="register-title" className={`${wrap} py-[clamp(72px,8vw,120px)]`}>
      <div className="pb-11">
        <Opening id="register-title" title="Your reasons are not only yours">Other teams rest decisions on the same facts. {PREMISES_NAME} gives each fact a number, a source and a current answer. A person confirms every change. Anyone can read it and cite it.</Opening>
      </div>
      <Register facts={facts} />
      <p className="mt-5"><Link href="/premises" className={`${underlined} inline-flex min-h-11 items-center font-semibold`}>{facts.length === 1 ? "See the register" : `See all ${facts.length} premises`}</Link></p>
      <div className="grid items-center gap-x-16 gap-y-8 pt-16 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div>
          <h3 className="text-balance font-serif text-[32px] leading-[1.2] tracking-normal">Put the number where the code is</h3>
          <p className="mt-3 max-w-[42ch]">Write it in a comment, a pull request or an architecture record. Anyone who reads it can look up whether it still holds.</p>
        </div>
        <Code facts={facts} />
      </div>
    </section>
  </div>;
}
