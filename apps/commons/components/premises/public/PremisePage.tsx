import type { PublicPremise } from "@repo/validators/premise";
import Link from "next/link";
import type { ReactNode } from "react";

import { wrap } from "@/components/marketing/landing";
import { insteadSentence } from "@/components/premises/writing/words";
import { PREMISES_NAME, premiseNumber, premisePath } from "@/lib/premises/name";
import { standing, suggestUrl } from "@/lib/premises/register-words";
import { answerText, premiseDayOrMonthText, premiseDayText } from "@/lib/premises/words";

import { CiteIt } from "./CiteIt";
import { link, OpenData, SourceLink } from "./shared";

// /premises/P-0031 (Public Premises FR-3, FR-5 to FR-9): one fact, its answer,
// its source and its history, readable without JavaScript. It never says who
// confirmed it, or that any decision rests on it.

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");
// The sizes of the page's own design, the same at every width.
const title = "font-display text-[42px] leading-[1.12] tracking-[-0.02em]";
const aside = "font-display text-[27px] leading-[1.2] tracking-normal";

function Part({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  return <section aria-labelledby={id}>
    <h2 id={id} className={title}>{name}</h2>
    <div className="mt-[18px] max-w-[58ch] text-pretty">{children}</div>
  </section>;
}

function History({ history }: { history: PublicPremise["history"] }) {
  // The first answer is at the top of the page already; later ones are said here.
  const answers = history.filter((entry) => entry.answer && !entry.corrected).length;
  return <ol className="m-0 mt-[26px] list-none border-b-2 border-[var(--mk-ink)] p-0">
    {history.map((entry, index) => <li key={`${entry.on}-${index}`} className={`grid gap-x-8 gap-y-1.5 py-[22px] min-[901px]:grid-cols-[170px_minmax(0,1fr)] ${index ? "border-t border-[var(--mk-line)]" : "border-t-2 border-[var(--mk-ink)]"}`}>
      <p className="font-semibold"><time dateTime={entry.on}>{premiseDayOrMonthText(entry.on)}</time></p>
      <div className="min-w-0">
        {entry.corrected ? <p className="mb-2"><strong className="font-semibold">Corrected on {premiseDayText(entry.corrected.on)}:</strong> {entry.corrected.reason} <span className="text-[var(--mk-muted)]">The entry below was wrong.</span></p> : null}
        <p className="wrap-anywhere">{entry.corrected ? <s>{entry.text}</s> : entry.text} {entry.answer && !entry.corrected && answers > 1 ? <>{answerText(entry.answer)} from then. </> : null}<SourceLink href={entry.sourceUrl}><span className="sr-only">Source: </span>{hostOf(entry.sourceUrl)}</SourceLink></p>
      </div>
    </li>)}
  </ol>;
}

export function PremisePage({ premise, site }: { premise: PublicPremise; site: string }) {
  const code = premiseNumber(premise.number);
  const gone = premise.answer === "NO_LONGER";
  const instead = insteadSentence(premise.instead);
  return <div className="text-lg leading-[1.5]">
    <div className={`-mt-2 pt-2 ${gone ? "on-coral bg-attention text-on-attention" : "on-mint bg-mint text-on-mint"}`}>
      <section className={`${wrap} pb-[60px] pt-16`}>
        <div className="mb-[18px] flex flex-wrap justify-between gap-x-6">
          <p className="text-xl leading-[1.5] font-semibold">Premise {code}</p>
          <nav aria-label="Breadcrumb"><Link href="/premises" className={`relative -my-2 inline-flex min-h-11 items-center ${link}`}>{PREMISES_NAME}</Link></nav>
        </div>
        <h1 className={`font-display tracking-[-0.03em] text-balance wrap-anywhere ${premise.statement.length > 60 ? "text-[clamp(36px,5.4vw,76px)] leading-[1.05]" : "text-[clamp(44px,7.6vw,110px)] leading-none"}`}>
          <span className="sr-only">{answerText(premise.answer)}: </span>{gone ? <s className="decoration-[.05em]">{premise.statement}</s> : premise.statement}
        </h1>
        <p className="mt-[30px] max-w-[46ch] text-2xl leading-[1.4]">{standing(premise)}</p>
        <p className="mt-2">Last confirmed by a person on {premiseDayText(premise.confirmedOn)}. Source: <SourceLink href={premise.sourceUrl}>{premise.sourceName}</SourceLink></p>
      </section>
    </div>

    <div className={`${wrap} grid items-start gap-x-[88px] gap-y-16 pt-[84px] min-[901px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]`}>
      <div className="grid min-w-0 gap-16">
        <Part id="why-title" name="Why it matters"><p>{premise.why}</p></Part>
        <section aria-labelledby="history-title">
          <h2 id="history-title" className={title}>What changed</h2>
          <History history={premise.history} />
        </section>
        {premise.holdsWhen ? <Part id="holds-title" name={gone ? "When it still holds" : "When it holds"}><p>{premise.holdsWhen}</p></Part> : null}
        <Part id="relied-title" name="If you relied on it"><p>{premise.ifYouReliedOnIt}</p>{instead ? <p className="mt-4">{instead}</p> : null}</Part>
      </div>

      <div className="grid min-w-0 gap-10">
        <section aria-labelledby="use-title" className="on-mint bg-mint p-[30px] text-on-mint">
          <h2 id="use-title" className={aside}>Do you rely on this?</h2>
          <p className="mb-[22px] mt-2.5">Add it to one of your decisions as a reason, with its number and source.</p>
          {/* A whole page load, not <Link>: that one asks ahead while the visitor is signed out, keeps
              the answer "sign in first", and would show it again right after they signed in. */}
          <a href={`/premises/use?premise=${code}`} className="mk-press inline-block rounded-sm bg-sidebar px-[22px] py-[15px] text-[17px] font-semibold text-stone [--focus-ring:var(--on-mint)]">Use in a decision</a>
        </section>
        <section aria-labelledby="cite-title">
          <h2 id="cite-title" className={aside}>Cite it</h2>
          <p className="mb-3.5 mt-2.5">In code, a pull request or a decision record.</p>
          <CiteIt text={`while ${code} holds`} site={site} path={premisePath(premise.number)} />
        </section>
        <section aria-labelledby="checked-title">
          <h2 id="checked-title" className={aside}>How it is checked</h2>
          <p className="mt-2.5 text-pretty">A person read the source and confirmed this answer on {premiseDayText(premise.confirmedOn)}. It changes only when a person confirms a change.</p>
          <p className="mt-3"><a href={suggestUrl(premise.number)} rel="noopener" className={link}>Suggest a correction</a></p>
        </section>
        <div className="border-t border-[var(--mk-line)] pt-6 text-base text-[var(--mk-muted)]"><OpenData /></div>
      </div>
    </div>
  </div>;
}
