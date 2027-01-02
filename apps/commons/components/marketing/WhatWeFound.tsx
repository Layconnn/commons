import Link from "next/link";

import { creamButton, sectionTitle, underlined, wrap } from "@/components/marketing/landing";
import found from "@/premises/examples.json";

// What we found in public projects (arch redesign FRD, FR-15, section 3; copy in
// the TDD). Every number comes from premises/examples.json. It names no project,
// and says who was written to, not "the projects' maintainers": one finding has
// not been sent to anyone. `register`: a fact is published, so there is one to read.
const WORDS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const word = (count: number) => WORDS[count] ?? String(count);
const date = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function WhatWeFound({ register = false }: { register?: boolean }) {
  const { checkedOn, projects, worthActingOn, inDecisions, maintainersAsked: asked } = found;
  const totals = [
    { count: projects, text: "public projects checked" },
    { count: worthActingOn, text: "with something worth acting on" },
    { count: inDecisions, text: "where a decision was out of date when it was written" },
  ];
  return <div className="bg-sidebar text-stone">
    <section aria-labelledby="found-title" className={`${wrap} grid items-center gap-x-16 gap-y-12 py-[clamp(72px,8vw,120px)] min-[900px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]`}>
      <div>
        <h2 id="found-title" className={sectionTitle}>What did you decide that is no longer true?</h2>
        <div className="mt-6 grid max-w-[54ch] gap-4 text-pretty text-[19px]">
          <p>On {date(checkedOn)} we checked {projects} public projects that write down their decisions. In {worthActingOn} we found something worth acting on. In {inDecisions} of those, a decision relied on software that had already been dropped when it was written.</p>
          <p>That is our own reading. On {date(asked.on)} we wrote to {word(asked.maintainers)} maintainers, about {word(asked.findings)} of the {word(worthActingOn)} findings.</p>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
          <Link href="/register" className={creamButton}>Start a workspace</Link>
          {register ? <Link href="/premises" className={`${underlined} py-3 text-[17px]`}>Read the register</Link> : null}
        </div>
      </div>
      <dl data-stagger="" className="rounded-sm bg-stone px-[30px] py-3 text-on-mint">
        {totals.map(({ count, text }, index) => <div key={text} className={`flex items-center gap-6 py-5 ${index ? "border-t border-on-mint" : ""}`}>
          <dt className="order-2 text-balance font-serif text-[21px] leading-[1.3]">{text}</dt>
          <dd className="order-1 min-w-[1.3em] font-display text-[clamp(44px,4.4vw,64px)] leading-none tracking-[-0.03em] [font-variant-numeric:lining-nums]">{count}</dd>
        </div>)}
      </dl>
    </section>
  </div>;
}
