import type { PublicPremiseFact } from "@repo/validators/premise";
import Link from "next/link";

import { sectionTitle, underlined, wrap } from "@/components/marketing/landing";
import { SourceLink } from "@/components/premises/public/shared";
import { premiseNumber, premisePath } from "@/lib/premises/name";
import { premiseDayText } from "@/lib/premises/words";

import { exampleFrom, type Example } from "./example";

// The first premise section of the landing page (arch redesign TDD, "The
// premise sections"). The example is a picture of the decision form in text:
// its answers are words, not buttons, because there is nothing here to answer.

const ANSWERS = ["Change it", "Rely on it anyway", "Not about this"];

function Notice({ example: { fact, headline, stoppedOn } }: { example: Example }) {
  return <figure className="m-0 border border-control-border bg-surface p-[clamp(20px,2.2vw,30px)]">
    <figcaption className="font-semibold">Example</figcaption>
    <div data-stagger="" className="mt-4 grid gap-3">
      <p className="border border-control-border bg-canvas px-4 py-3">&ldquo;{fact.statement}.&rdquo;</p>
      <div className="border-l-4 border-pier-broken bg-attention-soft px-[18px] py-4 text-[17px]">
        <p className="wrap-anywhere"><strong className="font-semibold">{headline}.</strong> It stopped on {premiseDayText(stoppedOn)}. Source: <SourceLink href={fact.sourceUrl}>{fact.sourceName}</SourceLink>. <Link href={premisePath(fact.number)} className={`${underlined} whitespace-nowrap`}>{premiseNumber(fact.number)}</Link></p>
        <ul className="m-0 mt-3 flex list-none flex-wrap gap-x-6 gap-y-1 border-t border-pier-broken p-0 pt-3 font-semibold">
          {ANSWERS.map((answer) => <li key={answer}>{answer}</li>)}
        </ul>
      </div>
    </div>
  </figure>;
}

export function WhileYouWrite({ facts }: { facts: PublicPremiseFact[] }) {
  const example = exampleFrom(facts);
  return <section id="writing" aria-labelledby="writing-title" className={`${wrap} grid gap-x-16 gap-y-10 pb-[clamp(72px,9vw,136px)] pt-[clamp(8px,1vw,16px)] min-[900px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] ${example ? "items-center" : "items-end"}`}>
    <div className={example ? "" : "contents"}>
      <h2 id="writing-title" className={sectionTitle}>Some reasons are out of date before you finish writing</h2>
      <div className={`grid max-w-[54ch] gap-4 text-pretty text-[19px] ${example ? "mt-6" : ""}`}>
        <p>Write down why you chose something. If it rests on a public fact that is no longer true, Commons tells you there and then, with the date and the source. You can change it, or rely on it anyway and say why.</p>
        <p>Commons checks by fixed rules. Your draft is not sent anywhere to do it.</p>
      </div>
    </div>
    {example ? <Notice example={example} /> : null}
  </section>;
}
