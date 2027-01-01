import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";

import { SpanBridge } from "@/components/arches";
import { creamButton, label, underlined, wrap } from "@/components/marketing/landing";
import { Closing, PageHero } from "@/components/marketing/PublicPage";

export const metadata: Metadata = {
  title: "Roadmap | Commons",
  description: "Where Commons is going: seven horizons, from daily use to enterprise, what has shipped and what comes next.",
};

// Roadmap (landing pages PRD, FR-9). Mirrors documentation/ROADMAP-commons.md;
// update both together. Horizons 1 to 6 have shipped (intelligence FRD,
// FR-51); Horizon 7 is next.
type Status = "Shipped" | "Now" | "Next" | "Later";
type Horizon = { id: string; name: string; status: Status; goal: string; items: string[]; live?: string[]; gate: string };

const HORIZONS: Horizon[] = [
  {
    id: "H1", name: "Foundations and daily use", status: "Shipped", goal: "Make Commons findable and usable every day.",
    live: ["Search and Ctrl K", "Event log and activity", "The new Home", "Markdown, reactions, follow and pin", "Decision reviews", "Daily digest email", "File uploads", "Invite links", "Edit history", "Settings", "Dashboard redesign", "Workspace settings", "Landing pages", "Live updates"],
    items: [],
    gate: "A test team of 3 to 5 people uses Commons daily for a week without moving threads back to chat.",
  },
  {
    id: "H2", name: "Signature depth", status: "Shipped", goal: "Make decisions the reason to use Commons.",
    items: [],
    live: ["Promote to decision", "Open questions", "Recorded dissent", "Decision types and templates", "Options matrix", "Confidence", "Revisit dates and assumptions", "Outcome reviews", "Decision graph", "Timeline and health", "Saved views"],
    gate: "Teams return to old decisions and use revisits; at least one decision is replaced through Commons.",
  },
  {
    id: "H3", name: "Real time", status: "Shipped", goal: "Quick talk without another chat tool.",
    items: [],
    live: ["Channels", "Direct messages", "Presence, status and typing", "Polls", "Promote a message", "Send later", "Reminders", "Slash commands", "Installable app", "Push notifications"],
    gate: "Quick talk happens in Commons instead of a separate chat tool.",
  },
  {
    id: "H4", name: "Knowledge", status: "Shipped", goal: "Write the specs that produce decisions.",
    items: [],
    live: ["Pages", "Block editor", "Templates", "Backlinks", "Decision embeds", "Block comments", "Page history", "Databases", "Collaborative editing", "Verified pages", "Meeting notes to decisions"],
    gate: "Proposals are written in Commons instead of an external editor.",
  },
  {
    id: "H5", name: "Work", status: "Shipped", goal: "Turn decisions into tracked work.",
    items: [],
    live: ["Tasks from follow-ups", "Projects and boards", "Cycles", "GitHub integration", "\"Why is this here?\"", "Automations", "ADR export"],
    gate: "Follow-up work is tracked in Commons and links back to its decision.",
  },
  {
    id: "H6", name: "Intelligence", status: "Shipped", goal: "Read the record so people do not have to.",
    items: [],
    live: ["Catch me up", "Ask the workspace", "Draft a decision", "Contradiction and duplicate checks", "Smart digest", "Cited sources throughout"],
    gate: "People use the brief instead of scrolling back.",
  },
  {
    id: "H7", name: "Enterprise", status: "Next", goal: "Meet a larger team's admin needs.",
    items: ["Organizations and teams", "Granular permissions", "Guests", "Audit log", "API and webhooks", "Imports", "SSO and SCIM", "Export and retention"],
    gate: "A team larger than 20 could adopt Commons.",
  },
];

const STATUS_STYLE: Record<Status, string> = {
  Shipped: "text-[var(--mk-accent)]",
  Now: "text-[var(--mk-ink)]",
  Next: "text-[var(--mk-ink)]",
  Later: "text-[var(--mk-faint)]",
};

// The list is long, so it runs in columns. A tick marks what is live.
function Items({ title, items, live = false }: { title: string; items: string[]; live?: boolean }) {
  return <div>
    <h3 className={label}>{title}</h3>
    <ul className="mt-2 grid gap-x-8 gap-y-1.5 text-[1.03125rem] sm:grid-cols-2">
      {items.map((item) => <li key={item} className="flex gap-2.5">{live ? <Check aria-hidden="true" size={18} strokeWidth={1.8} className="mt-[0.24em] shrink-0 text-[var(--mk-accent)]" /> : <span aria-hidden="true" className="mt-[0.62em] size-1.5 shrink-0 bg-[var(--mk-faint)]" />}<span><span>{item}</span>{live ? <span className="sr-only"> (live)</span> : null}</span></li>)}
    </ul>
  </div>;
}

export default function Roadmap() {
  return <div className="text-lg leading-[1.5]">
    {/* An arch for each horizon: stone once it has shipped. */}
    <PageHero title="Seven horizons, one loop." phrases={["Seven horizons,", "one loop."]} foot={<SpanBridge spans={HORIZONS.map((horizon) => ({ name: horizon.id, built: horizon.status === "Shipped" }))} />}>
      <p>Each horizon deepens the same loop: discuss, decide, document, do, review. A horizon is done when its gate is met by a real team, not when its list is.</p>
    </PageHero>

    <ol aria-label="Horizons" className={`${wrap} py-[clamp(52px,6vw,96px)]`}>
      {HORIZONS.map((horizon, index) => <li key={horizon.id} className={index === 0 ? "border-t-2 border-text-primary" : index === HORIZONS.length - 1 ? "border-b-2 border-t border-b-text-primary border-t-border" : "border-t border-border"}>
        <article aria-labelledby={`${horizon.id}-title`} className="grid gap-x-12 gap-y-4 py-9 min-[900px]:grid-cols-[120px_minmax(0,1fr)_minmax(0,1.4fr)]">
          <p className="flex gap-3 font-semibold min-[900px]:block"><span className="min-[900px]:block">{horizon.id}</span><span className={STATUS_STYLE[horizon.status]}>{horizon.status}</span></p>
          <div>
            <h2 id={`${horizon.id}-title`} className="text-balance font-display text-[clamp(28px,2.6vw,38px)] leading-[1.1] tracking-[-0.02em]">{horizon.name}</h2>
            <p className="mt-2 text-pretty">{horizon.goal}</p>
            <p className="mt-5 max-w-[46ch] text-pretty text-[1.03125rem]"><span className="font-semibold">Gate: </span>{horizon.gate}</p>
          </div>
          <div className="grid content-start gap-6">
            {horizon.live ? <Items title="Live" items={horizon.live} live /> : null}
            {horizon.items.length ? <Items title={horizon.live ? "In progress" : "Planned"} items={horizon.items} /> : null}
          </div>
        </article>
      </li>)}
    </ol>

    <Closing title="Free while Commons is in early access.">
      <Link href="/register" className={creamButton}>Start a workspace</Link>
      <Link href="/changelog" className={`${underlined} py-3 text-[17px]`}>Read the changelog</Link>
    </Closing>
  </div>;
}
