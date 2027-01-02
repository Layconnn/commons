import type { Metadata } from "next";
import Link from "next/link";

import { Ticks, creamButton, label, sectionTitle, underlined, wrap } from "@/components/marketing/landing";
import { ProductShot } from "@/components/marketing/ProductShot";
import { Closing, Opening, PageHero, room } from "@/components/marketing/PublicPage";

export const metadata: Metadata = {
  title: "Decisions | Commons",
  description: "How a decision record works in Commons: proposals, reviews, finalizing, replacement with a reason, and a revision history that keeps earlier reasoning visible.",
};

// Decisions (landing pages PRD, FR-6): decision records in depth, with a
// worked example. Rules described here match decision.service.ts and
// decision-review.service.ts.
const RECORD = [
  { term: "Question", value: "Move notifications to Vercel Queues" },
  { term: "Outcome", value: "Vercel Queues, with retries and a dead-letter topic." },
  { term: "Rationale", value: "Railway's free tier ended; Vercel Queues keeps us at $0 and the worker code is shared." },
  { term: "Alternatives", value: "Pay for Railway; Upstash QStash." },
  { term: "Follow-up", value: "Move the digest job next; remove the Railway worker after a week." },
  { term: "Came from", value: "Which queue should notifications use?" },
];

const LIFECYCLE = [
  { step: "Proposal", body: "Anyone in the workspace proposes from a discussion. It links back to the conversation that produced it." },
  { step: "Review", body: "The author or a manager asks reviewers. Each approves, or objects with a note." },
  { step: "Decided", body: "A manager finalizes once there is an outcome and a rationale and the review rule is met." },
  { step: "Replaced", body: "When things change, a manager replaces it with a new decision and records why." },
];

export default function Decisions() {
  return <div className="text-lg leading-[1.5]">
    <PageHero title="A decision is only as good as its reasons." phrases={["A decision is", "only as good", "as its reasons."]}>
      <p>Chat keeps the conversation; Commons keeps the conclusion. A decision record holds what was decided, why, what else was considered, and who agreed, linked to the discussion it came from.</p>
    </PageHero>

    <section aria-labelledby="record-title" className={`${wrap} ${room}`}>
      <Opening id="record-title" name="An example record" title="Everything a newcomer needs, in one place.">Months later, someone asks why notifications run on Vercel Queues. The answer is one link away, with the reasons and the alternatives that lost.</Opening>
      <dl data-stagger="" className="mt-12 border-b-2 border-t-2 border-text-primary">
        {RECORD.map((row, index) => <div key={row.term} className={`grid gap-x-12 gap-y-1 py-5 sm:grid-cols-[200px_minmax(0,1fr)] ${index ? "border-t border-border" : ""}`}>
          <dt className="font-semibold">{row.term}</dt>
          <dd className={row.term === "Question" || row.term === "Outcome" ? "text-balance font-serif text-[25px] leading-[1.3]" : "max-w-[72ch]"}>{row.value}</dd>
        </div>)}
      </dl>
    </section>

    <section aria-labelledby="lifecycle-title" className={`${wrap} ${room}`}>
      <Opening id="lifecycle-title" name="The lifecycle" title="From proposal to replacement." />
      <ol className="mt-12 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
        {LIFECYCLE.map((item, index) => <li key={item.step} className="border-t-2 border-text-primary pt-4">
          <p className="font-semibold" aria-hidden="true">{index + 1}</p>
          <h3 className="mt-2 font-serif text-[25px] leading-[1.3]">{item.step}</h3>
          <p className="mt-1.5 text-pretty text-[1.03125rem]">{item.body}</p>
        </li>)}
      </ol>
    </section>

    <section aria-labelledby="reviews-title" className={`${wrap} ${room} grid items-center gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.25fr]`}>
      <div>
        <p className={`${label} mb-3`}>Reviews</p>
        <h2 id="reviews-title" className={sectionTitle}>Agreement you can point to.</h2>
        <Ticks items={["Ask named reviewers on any proposal", "Require everyone, or at least a set number, to approve", "An objection needs a note, so the disagreement is on the record", "A manager can finalize without the rule met, but must say why"]} />
      </div>
      <div><ProductShot name="decision" alt="A proposal under review: one of two reviewers approved, one still waiting, with the rule that everyone asked must approve" /></div>
    </section>

    <section aria-labelledby="replace-title" className={`${wrap} ${room} grid items-center gap-x-16 gap-y-10 lg:grid-cols-[1.25fr_1fr]`}>
      <div className="lg:order-2">
        <p className={`${label} mb-3`}>Replacement</p>
        <h2 id="replace-title" className={sectionTitle}>Change your mind in the open.</h2>
        <Ticks items={["Replace a decision with a new one and record why", "The old record stays readable, marked as replaced", "The replacement history shows the whole chain, from either end"]} />
      </div>
      <div className="lg:order-1"><ProductShot name="replaced" alt="A replaced decision, 'Use BullMQ for notifications', showing what replaced it and why, who authorized it, the reason that is no longer true, an objection and its history" /></div>
    </section>

    <section aria-labelledby="history-title" className={`${wrap} ${room} grid items-center gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.25fr]`}>
      <div>
        <p className={`${label} mb-3`}>Revision history</p>
        <h2 id="history-title" className={sectionTitle}>Nothing is edited silently.</h2>
        <Ticks items={["Creating, editing, finalizing and replacing each add a version", "Each version keeps the content as it was at that moment", "Two people editing at once cannot overwrite each other"]} />
      </div>
      <div><ProductShot name="revisions" alt="A decided record's follow-up notes, replacement history, and revision history starting with 'Proposal created, version 1'" /></div>
    </section>

    <Closing title="Record your next decision properly." text="Free while Commons is in early access.">
      <Link href="/register" className={creamButton}>Start a workspace</Link>
      <Link href="/features" className={`${underlined} py-3 text-[17px]`}>See every feature</Link>
    </Closing>
  </div>;
}
