import type { Metadata } from "next";
import Link from "next/link";

import { creamButton, underlined, wrap } from "@/components/marketing/landing";
import { Closing, Opening, PageHero, room } from "@/components/marketing/PublicPage";

export const metadata: Metadata = {
  title: "About | Commons",
  description: "Why Commons exists, what it values, and how it is built: in public, for small software teams.",
};

// About (landing pages PRD, FR-10). Values and limits come from
// documentation/PRODUCT-commons.md.
const VALUES = [
  { title: "Context over volume", body: "A decision is only useful with the discussion and the reasons behind it, so Commons keeps them linked." },
  { title: "History is never rewritten", body: "Decisions change by being replaced, and every earlier version stays readable." },
  { title: "Safe by default", body: "Every read and write is checked against workspace membership on the server; hiding a button is never the only protection." },
  { title: "Honest claims", body: "We describe a feature as working only after it is tested and seen working, and we do not claim scale we have not measured." },
];

const NOT = [
  "A general-purpose Notion or GitHub clone: features are added when they help a team remember why.",
  "A chat tool for its own sake: channels and direct messages exist so quick talk can become a decision, next to the record.",
  "Something to pay for, yet. Commons is free while it is in early access.",
];

export default function About() {
  return <div className="text-lg leading-[1.5]">
    <PageHero title="Commons remembers why." phrases={["Commons", "remembers why."]}>
      <p>Small software teams lose the reasoning behind their decisions across chat, issues, documents and long threads. Six months later, nobody remembers why the queue runs where it does, or which option almost won.</p>
      <p>Commons keeps the discussion, the decision it produced, the alternatives that were turned down, and every later change, in one place, so a newcomer or a returning teammate can understand why things are the way they are.</p>
    </PageHero>

    <section aria-labelledby="values-title" className={`${wrap} ${room}`}>
      <Opening id="values-title" name="What we value" title="Four rules we build by." />
      <div data-stagger="" className="mt-12 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
        {VALUES.map((value) => <div key={value.title} className="border-t-2 border-text-primary pt-4">
          <h3 className="text-balance font-serif text-[25px] leading-[1.3]">{value.title}</h3>
          <p className="mt-2 text-pretty text-[1.03125rem]">{value.body}</p>
        </div>)}
      </div>
    </section>

    <section aria-labelledby="public-title" className={`${wrap} ${room}`}>
      <Opening id="public-title" name="How it is built" title="In public, from Lagos.">Commons is built by an independent engineer, in the open. Every change starts as a GitHub issue and lands through a reviewed, tested pull request. The code is open source under the MIT license: read it, run it, build on it. <a href="https://github.com/Layconnn/commons" className={underlined}>Read the code on GitHub</a></Opening>
    </section>

    <section aria-labelledby="not-title" className={`${wrap} ${room}`}>
      <Opening id="not-title" title="What Commons is not" />
      <ul className="mt-12 border-b-2 border-t-2 border-text-primary">
        {NOT.map((item, index) => <li key={item} className={`max-w-none text-pretty py-6 font-serif text-[clamp(20px,1.8vw,25px)] leading-[1.4] ${index ? "border-t border-border" : ""}`}>{item}</li>)}
      </ul>
    </section>

    <Closing title="Free while Commons is in early access.">
      <Link href="/register" className={creamButton}>Start a workspace</Link>
      <Link href="/roadmap" className={`${underlined} py-3 text-[17px]`}>See the roadmap</Link>
    </Closing>
  </div>;
}
