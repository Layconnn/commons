import Link from "next/link";

import { HeroBridge } from "@/components/marketing/HeroBridge";
import { creamButton, underlined, wrap } from "@/components/marketing/landing";
import { ProductShot } from "@/components/marketing/ProductShot";
import { SharedReasons } from "@/components/marketing/premises/SharedReasons";
import { WhileYouWrite } from "@/components/marketing/premises/WhileYouWrite";
import { Closing, Opening } from "@/components/marketing/PublicPage";
import { TextReveal } from "@/components/marketing/TextReveal";
import { WhatWeFound } from "@/components/marketing/WhatWeFound";
import { KeepCurrent } from "@/components/premises/public/KeepCurrent";
import { premisesLive, publishedPremises } from "@/server/premises/public";

// The title and description are the site's own, in app/layout.tsx.

// Home (arch redesign FRD, FR-15 to FR-17). Every claim here matches shipped
// code. A decision comes back on the day its team chose to look again
// (decision-reminders.service.ts); a person marks a reason as failed. Commons
// does not watch facts yet, so nothing here says it does. What we found in public
// projects does not need the register. The two sections about Public Premises,
// and every link to it, are here only once a fact is published, and show nothing
// that is not.

// An invented team. What it says about Redis and Valkey, and when, is real.
const STORY: { date: string; title: string; body: string; broke?: boolean }[] = [
  {
    date: "12 February 2024", title: "Maya’s team agrees to keep sessions in Redis.",
    body: "They write down why. Redis is BSD licensed, so they can host it anywhere. Session reads stay under five milliseconds. They choose 2 April as the day to look again.",
  },
  {
    date: "The same day", title: "Ada disagrees, and it goes on the record.",
    body: "“One company owns that license. It can change.” Ada commits to the decision anyway.",
  },
  {
    date: "20 March 2024", title: "Redis announces it is leaving the BSD license.", broke: true,
    body: "The first reason is no longer true. On 2 April Commons reminds Maya to look again. Maya marks the reason as failed, on the same page as Ada’s objection and the options they turned down.",
  },
  {
    date: "9 April 2024", title: "“Move sessions to Valkey” replaces it.",
    body: "The first record stays readable, with the reason it ended. Whoever joins next year can follow the whole story.",
  },
];

const FEATURES = [
  { title: "Discussions", body: "Talk it through in threads, then turn the thread into a proposal." },
  { title: "Reviews", body: "Name who must agree. Approvals and objections stay with the decision." },
  { title: "Replacements", body: "A new decision links to the one it replaces, and says why." },
  { title: "Edit history", body: "Every change is kept, so the record stays honest." },
  { title: "Your data", body: "Download everything in your account as JSON whenever you like." },
];

export default async function Home() {
  const facts = (await premisesLive()) ? await publishedPremises() : [];
  const live = facts.length > 0;
  return <div className="text-lg leading-[1.5]">
    {/* Under the navbar by 8 px, so no paper shows while the page fades in. */}
    <div className="-mt-2 overflow-x-clip bg-sidebar pt-2 text-stone">
      <section>
        <div className={`${wrap} grid items-end gap-x-16 gap-y-10 pt-[clamp(20px,2vw,30px)] min-[900px]:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]`}>
          <TextReveal as="h1" text="It was right at the time." phrases={["It was right", "at the time."]} lines className="font-display text-[clamp(50px,8.3vw,120px)] leading-[.98] tracking-[-0.04em]" />
          <div className="flex flex-col gap-[26px] pb-3">
            <p className="max-w-[34ch] text-xl leading-[1.5]">Commons keeps the reasons behind your team&rsquo;s decisions, and brings each one back on the day you choose to look again.</p>
            <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
              <Link href="/register" className={creamButton}>Start a workspace</Link>
              <a href="#decision" className={`${underlined} py-3 text-[17px]`}>See how it works</a>
            </div>
          </div>
        </div>
        <HeroBridge />
      </section>
    </div>

    <section id="decision" aria-labelledby="decision-title" className="py-[clamp(72px,8.5vw,128px)]">
      <div className={`${wrap} pb-[52px]`}>
        <Opening id="decision-title" title="How a decision finds its way back to you"><strong className="font-semibold">Example.</strong> One record, from the day it was agreed to the day it was replaced. The team is invented. What happened to Redis is not.</Opening>
      </div>
      <ol>
        {STORY.map((step, index) => <li key={step.date} className={step.broke ? "on-coral bg-pier-broken text-on-mint" : ""}>
          <div className={wrap}>
            <div className={`grid gap-2 py-[30px] min-[900px]:grid-cols-[200px_minmax(0,1.15fr)_minmax(0,1fr)] min-[900px]:gap-12 ${index === 0 ? "border-t-2 border-text-primary" : index === STORY.length - 1 ? "border-b-2 border-text-primary" : step.broke ? "" : "border-t border-border"}`}>
              <p className="font-semibold">{step.date}</p>
              <h3 className="text-balance font-serif text-[25px] leading-[1.3]">{step.title}</h3>
              <p>{step.body}</p>
            </div>
          </div>
        </li>)}
      </ol>
    </section>

    {live ? <>
      <WhileYouWrite facts={facts} />
      <SharedReasons facts={facts} />
      <KeepCurrent />
    </> : null}

    {/* On paper like the story, so it needs room above only after the mint band. */}
    <section id="record" aria-labelledby="record-title" className={`${wrap} pb-[clamp(72px,9vw,136px)] ${live ? "pt-[clamp(72px,9vw,136px)]" : "pt-[clamp(8px,1vw,16px)]"}`}>
      <div className="pb-12">
        <Opening id="record-title" title="The argument, the answer and the objection, kept together">A record that was replaced, as it looks in Commons: what took its place, the reason that gave way, and who objected. <Link href="/features" className={underlined}>See everything Commons does</Link></Opening>
      </div>
      <ProductShot name="replaced" phoneCrop alt="A replaced decision in Commons, “Use BullMQ for notifications”. It names the decision that replaced it and why, then its outcome, the reason it rested on, marked no longer true, Lee Chen’s objection and its history." />
      <dl data-stagger="" className="mt-[52px] grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 min-[1200px]:grid-cols-5 gap-y-[30px]">
        {FEATURES.map((feature) => <div key={feature.title}>
          <dt className="font-serif text-[21px] leading-[1.3]">{feature.title}</dt>
          <dd className="mt-1.5 text-[16.5px]">{feature.body}</dd>
        </div>)}
      </dl>
    </section>

    <WhatWeFound register={live} />
    <Closing joined title="Free while Commons is in early access.">
      <Link href="/register" className={creamButton}>Start a workspace</Link>
    </Closing>
  </div>;
}
