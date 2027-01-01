import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AlarmClock, AtSign, BadgeCheck, Bookmark, BookOpen, BotMessageSquare, Building2, CalendarClock, CircleQuestionMark, ClipboardCheck, Database, Download, FileCode, FileLock2, FileSearch, FileText, FileUp, GitPullRequest, Handshake, Hash, History, Inbox, IterationCw, KeyRound, LayoutTemplate, ListChecks, ListTodo, LockKeyhole, Mail, MessageSquare, MessageSquareQuote, MessageSquareText, MessagesSquare, Milestone, Network, Newspaper, NotebookPen, PackageCheck, PenLine, Pin, Power, Quote, Radio, Replace, Scale, ScanSearch, Search, ShieldCheck, SlidersHorizontal, Smartphone, Sparkles, SquareCheckBig, SquareKanban, SquareSlash, Table2, TrendingUp, Unplug, Users, UsersRound, Vote, WandSparkles, Webhook, Workflow } from "lucide-react";

import { Card, creamButton, label, sectionTitle, underlined, wrap } from "@/components/marketing/landing";
import { ProductShot } from "@/components/marketing/ProductShot";
import { Closing, Opening, PageHero, room } from "@/components/marketing/PublicPage";
import { disclosureSections } from "@/lib/ai/disclosure";
import { USER_PER_DAY, WORKSPACE_PER_DAY } from "@/lib/ai/limits";

export const metadata: Metadata = {
  title: "Product | Commons",
  description: "What each part of Commons does today: Home and search, decision records and reviews, decisions with depth (templates, options matrix, dissent, revisits, outcome reviews and the decision graph), threaded discussions, real time (channels, direct messages, presence, polls, reminders, slash commands and an installable app), knowledge (pages, a block editor, templates, decision embeds, comments, history, databases, editing together, verified pages and meeting notes to decisions), work (tasks from decisions, delivery, projects and boards, cycles, GitHub links, \"Why is this here?\", automations and ADR export), intelligence (Catch me up, Ask the workspace, draft a decision, duplicate and contradiction checks and a smarter digest, all with cited sources, and what is sent to the model), enterprise (teams, granular permissions, guests, an audit log, an API and signed webhooks, imports, single sign-on with OpenID Connect, SCIM, workspace export and retention), and security and your data.",
};

// Features (landing pages PRD, FR-5): every live feature by pillar beside a
// real screen. Every claim matches shipped code; the
// "Decisions with depth" band is Horizon 2 (signature depth FRD, FR-45), the
// "Real time" band is Horizon 3 (real time FRD, FR-69), the "Knowledge" band
// is Horizon 4 (knowledge FRD, FR-75), the "Work" band is Horizon 5 (work
// FRD, FR-81), the "Intelligence" band is Horizon 6 (intelligence FRD,
// FR-51) and the "Enterprise" band is Horizon 7 (enterprise FRD, FR-80).
type Item = { icon: LucideIcon; title: string; body: string };
type Pillar = { id: string; name: string; title: string; shot: "search" | "decision" | "history" | "sessions"; alt: string; items: Item[]; more?: { href: string; text: string } };

const PILLARS: Pillar[] = [
  {
    id: "home", name: "Home and navigation", title: "Start each day with what needs you.", shot: "search",
    alt: "Search across every workspace for 'queue': decisions first, then discussions, with filters for workspace, status and date",
    items: [
      { icon: Inbox, title: "Needs you", body: "Reviews, mentions and replies waiting on you, in one place on Home." },
      { icon: TrendingUp, title: "Workspace pulse", body: "Each workspace's week at a glance, and what was decided." },
      { icon: Search, title: "Search and Ctrl K", body: "One search across discussions, replies and decisions; jump anywhere from the keyboard." },
      { icon: Mail, title: "Daily digest", body: "One email at the hour you choose, in your time zone; leave out any workspace." },
    ],
  },
  {
    id: "decisions", name: "Decisions", title: "The reason Commons exists.", shot: "decision",
    alt: "A proposal with its outcome, rationale and alternatives, and a review with one of two approvals",
    items: [
      { icon: Scale, title: "Decision records", body: "Question, outcome, rationale, alternatives and follow-up, linked to the discussion." },
      { icon: Users, title: "Reviews", body: "Ask named reviewers; require everyone, or at least a set number, to approve." },
      { icon: Replace, title: "Replacement", body: "Replace a decision with a reason; the chain stays readable from either end." },
      { icon: History, title: "Revision history", body: "Every create, edit, finalize and replace is a version you can read." },
    ],
    more: { href: "/decisions", text: "Decisions in depth" },
  },
  {
    id: "conversations", name: "Conversations", title: "Talk that stays findable.", shot: "history",
    alt: "A discussion's history: the current version and the original, with removed words struck through and added words highlighted",
    items: [
      { icon: MessagesSquare, title: "Threaded replies", body: "Up to eight levels deep, so each answer stays under its question." },
      { icon: AtSign, title: "Mentions and reactions", body: "Bring people in with @; react instead of writing +1." },
      { icon: Pin, title: "Pins and follows", body: "Keep the answer on top; follow the discussions you care about." },
      { icon: MessageSquare, title: "Edit history", body: "See every earlier version, with what each edit changed." },
    ],
  },
  {
    id: "security", name: "Security and your data", title: "Built to be trusted with the record.", shot: "sessions",
    alt: "Settings, Security, Sessions: every device signed in to the account, with the current one marked",
    items: [
      { icon: KeyRound, title: "Two-step sign-in", body: "Authenticator codes and ten recovery codes; secrets stored encrypted." },
      { icon: ShieldCheck, title: "Sessions and log", body: "Every signed-in device, and 90 days of security events." },
      { icon: Download, title: "Export and close", body: "Your data as JSON, pages as Markdown, databases as CSV, with your AI settings and ratings; 30 days to change your mind after closing." },
      { icon: FileLock2, title: "Private files", body: "Short-lived signed links; 1 GB per workspace." },
    ],
    more: { href: "/security", text: "How Commons is secured" },
  },
];

// Signature depth (Horizon 2): the structure around a decision, from where it
// came from to whether it worked.
const DEPTH: Item[] = [
  { icon: LayoutTemplate, title: "Types and templates", body: "General, ADR, RFC, product, policy and incident records, each with the fields that type needs." },
  { icon: Table2, title: "Options matrix", body: "Score each option against weighted criteria; Commons works out the totals." },
  { icon: MessageSquareQuote, title: "Promote and ask", body: "Turn a reply, or the words you selected, into a decision; mark a reply as an open question." },
  { icon: Handshake, title: "Disagree and commit", body: "Approve and say why you disagree; the dissent note stays on the record." },
  { icon: CalendarClock, title: "Revisits and assumptions", body: "Write down what must hold true; the owner is reminded on the revisit date." },
  { icon: ClipboardCheck, title: "Outcome reviews", body: "Record whether it worked and what you learned, then keep, revisit or replace it." },
  { icon: Network, title: "Links and graph", body: "Depends on, conflicts with, relates to: see how decisions connect, as a graph or a list." },
  { icon: ListChecks, title: "Timeline and health", body: "Decisions month by month, and what is overdue, unowned or resting on a failed assumption." },
  { icon: Bookmark, title: "Saved views", body: "Keep any filtered list, timeline or graph one click away in your sidebar." },
];

// Real time (Horizon 3): quick talk in the same place as the decisions it
// leads to, live in every open tab.
const REAL_TIME: Item[] = [
  { icon: Hash, title: "Channels", body: "Public and private channels with a topic; browse and join the public ones, archive what is done." },
  { icon: MessagesSquare, title: "Direct messages", body: "One to one, a small group, or notes to yourself, with unread counts and mentions." },
  { icon: Radio, title: "Presence and status", body: "Active or away, do not disturb, and a status that clears itself; see who is typing." },
  { icon: Vote, title: "Polls", body: "Single or multiple choice, anonymous if you like, in a channel or a discussion; turn the result into a proposal." },
  { icon: Milestone, title: "Messages become decisions", body: "Promote a message, or the words you selected, into a decision; move a thread into a discussion." },
  { icon: AlarmClock, title: "Send later and reminders", body: "Schedule a message in your time zone; get reminded about any message, reply, discussion or decision." },
  { icon: SquareSlash, title: "Slash commands", body: "/decide, /poll, /remind, /status, /dnd and more, straight from the composer." },
  { icon: Smartphone, title: "Installable app and push", body: "Install Commons on your phone or computer; push per device, with quiet hours and previews you control." },
  { icon: LockKeyhole, title: "Private stays private", body: "Private channels and messages never show in search, activity or anyone else's export." },
];

// Knowledge (Horizon 4): the specs, proposals and meeting notes that produce
// decisions, written next to them and together.
const KNOWLEDGE: Item[] = [
  { icon: FileText, title: "Pages", body: "Nested pages in a sidebar tree; workspace, locked or private; owners, a trash, search and Ctrl K." },
  { icon: PenLine, title: "Block editor", body: "Headings, to-dos, tables, toggles, callouts, images and files; type / for any block, or write Markdown." },
  { icon: LayoutTemplate, title: "Templates", body: "Proposal, RFC, meeting notes, runbook and more built in, or save any page as your own." },
  { icon: BookOpen, title: "Decision embeds", body: "Put a live decision in the page that argues for it, propose one from any paragraph, and see backlinks." },
  { icon: MessageSquareText, title: "Comments and history", body: "Comment on a sentence or a block; compare versions and restore an earlier one." },
  { icon: Database, title: "Databases", body: "Typed properties in a table or a board, with filters, sorts and saved views; export as CSV." },
  { icon: UsersRound, title: "Editing together", body: "Write in the same page at once, with cursors, who is here, and changes kept while offline." },
  { icon: BadgeCheck, title: "Verified pages", body: "Owners verify a page until a review date, and are reminded when it is due." },
  { icon: NotebookPen, title: "Meeting notes to decisions", body: "Decision lines become proposals; to-dos become action items that follow their decision." },
];

// Work (Horizon 5): the tasks that carry a decision out, and the code that
// ships them, each linked back to the decision behind it.
const WORK: Item[] = [
  { icon: SquareCheckBig, title: "Tasks", body: "Keys like COM-42, status, priority, assignee and due date; a list with saved views, My tasks, search and Ctrl K." },
  { icon: ListTodo, title: "Tasks from decisions", body: "Turn a decision's follow-ups, a meeting's action items, a message or a reply into tasks that link back to it." },
  { icon: PackageCheck, title: "Delivery", body: "Every decision shows its tasks and progress, and reads Delivered when the last one is done." },
  { icon: SquareKanban, title: "Projects and boards", body: "Projects with a lead, a target date and their decisions; drag cards on a board, or move them from the keyboard." },
  { icon: IterationCw, title: "Cycles", body: "Automatic cycles that roll unfinished work over, with a report of what got done and which decisions were delivered." },
  { icon: GitPullRequest, title: "GitHub links", body: "Name COM-42 in a pull request, branch or commit and it links itself with its live state; add links by hand too." },
  { icon: CircleQuestionMark, title: "\"Why is this here?\"", body: "Paste a pull request, issue or commit and see the task and decision behind it; optionally say so on the pull request." },
  { icon: Workflow, title: "Automations", body: "When this happens, do that: rules for tasks, decisions and pull requests, with templates and a log of every run." },
  { icon: FileCode, title: "ADR export", body: "Download a decision as an ADR, export them all as a zip, or publish them to a folder in your repository." },
];

// Intelligence (Horizon 6): Commons reads the record so people do not have
// to, citing every claim, and only from what the person asking can read.
const INTELLIGENCE: Item[] = [
  { icon: Sparkles, title: "Catch me up", body: "What changed since your last visit, with what needs you first and a short brief that cites every claim." },
  { icon: BotMessageSquare, title: "Ask the workspace", body: "Ask in plain words, or about one decision, page or channel; the answer comes from your record, with decision cards." },
  { icon: WandSparkles, title: "Draft a decision", body: "Turn a discussion, a thread or a page into a proposal with cited fields; you edit it, and it is marked AI-assisted." },
  { icon: ScanSearch, title: "Duplicate and contradiction checks", body: "Before you propose or finalize, see similar decisions and whether yours repeats or contradicts one; link the conflict in one step." },
  { icon: Newspaper, title: "Smart digest", body: "An \"In brief\" summary at the top of the daily email, made only from what every member can read." },
  { icon: Quote, title: "Cited sources", body: "Every sentence links to the items it came from; a sentence with no source is never shown, and sources you cannot open are dropped." },
  { icon: Power, title: "Off until a manager turns it on", body: "Each workspace starts with AI off; a manager reads what is sent and to whom first. Turning it off deletes every saved answer." },
  { icon: SlidersHorizontal, title: "Your controls", body: "Hide every AI feature for yourself, leave \"In brief\" out of your digest, and rate answers as helpful or not." },
  { icon: Unplug, title: "Works without AI", body: "What changed and similar decisions work with AI off or not set up; only the summaries need the model." },
];

// What is sent and under which terms (FR-51): the disclosure a manager reads
// before turning AI on, for the free tier this service runs on today.
const AI_TERMS = disclosureSections("free").filter((section) => section.title !== "What AI does");

// Enterprise (Horizon 7): what a larger team's admins, security people and
// other tools need, without changing how everyone else works.
const ENTERPRISE: Item[] = [
  { icon: UsersRound, title: "Teams", body: "Mention a team, bring it into a channel, give it decisions and tasks to own, and see them all on its page." },
  { icon: SlidersHorizontal, title: "Granular permissions", body: "Choose the lowest role for each ability, then give more to a person or a team; the same check guards the app and the API." },
  { icon: Handshake, title: "Guests", body: "Invite someone from outside to one channel, page or decision, until a date you pick. They see nothing else." },
  { icon: FileSearch, title: "Audit log", body: "Who changed roles, created tokens, signed in or finalized a decision, filterable and exportable as CSV or JSON." },
  { icon: FileCode, title: "API", body: "Personal and workspace tokens with scopes and an expiry, and a documented REST API that checks your permissions." },
  { icon: Webhook, title: "Webhooks", body: "Signed events when a decision is finalized or anything else changes, retried until your system answers." },
  { icon: FileUp, title: "Imports", body: "Bring in Markdown, CSV or a Notion export, see what will be made first, and undo it if it is not right." },
  { icon: Building2, title: "SSO and SCIM", body: "Sign in through your identity provider with OpenID Connect; people join and leave as your directory says." },
  { icon: Download, title: "Export and retention", body: "Download the whole workspace as files you can read anywhere, and choose how long messages and the audit log are kept." },
];

const pillarLinks = (pillars: Pillar[]) => pillars.map((pillar) => ({ id: pillar.id, name: pillar.name }));
const SECTIONS = [...pillarLinks(PILLARS.slice(0, 2)), { id: "depth", name: "Decisions with depth" }, ...pillarLinks(PILLARS.slice(2, 3)), { id: "realtime", name: "Real time" }, { id: "knowledge", name: "Knowledge" }, { id: "work", name: "Work" }, { id: "intelligence", name: "Intelligence" }, { id: "enterprise", name: "Enterprise" }, ...pillarLinks(PILLARS.slice(3))];

// Nine things under one title, with no picture.
function FeatureBand({ id, name, title, lead, items, children }: { id: string; name: string; title: string; lead: string; items: Item[]; children?: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className={`${wrap} ${room} scroll-mt-4`}>
    <Opening id={`${id}-title`} name={name} title={title}>{lead}</Opening>
    <div className="mt-12 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => <Card key={item.title} compact icon={item.icon} title={item.title}>{item.body}</Card>)}
    </div>
    {children}
  </section>;
}

function DepthBand() {
  return <FeatureBand id="depth" name="Decisions with depth" title="From the first question to whether it worked." lead="A decision is more than its outcome. Commons keeps the options you weighed, who disagreed and why, what had to stay true, and what happened next." items={DEPTH}>
    {/* Public Premises (row A12a): what its first release does, and no more. */}
    <div className="mt-14 border-y-2 border-text-primary py-8">
      <h3 className="font-serif text-[25px] leading-[1.3]">Facts that stopped being true</h3>
      <p className="mt-4 max-w-[80ch] text-pretty text-[1.03125rem]">Decisions rest on facts: a version still gets fixes, a license still allows what you do. Commons keeps a public register of such facts, each with its official source. When a decision you write names one that is no longer true, you see it beside your text. Change the decision, rely on the fact anyway and say why, or say it is not about this. Your answer stays on the record, and nothing is blocked.</p>
      <p className="mt-4 max-w-[80ch] text-pretty text-[1.03125rem]">A person confirms every answer in the register. The check runs in your browser, so what you have not saved is not sent for it.</p>
    </div>
  </FeatureBand>;
}

function RealTimeBand() {
  return <FeatureBand id="realtime" name="Real time" title="Quick talk, next to the record." lead="Channels and direct messages without another chat tool. New messages, votes and typing appear in seconds in every open tab, and anything worth keeping becomes a decision in one step." items={REAL_TIME} />;
}

function KnowledgeBand() {
  return <FeatureBand id="knowledge" name="Knowledge" title="Write the specs that produce decisions." lead="Proposals, runbooks and meeting notes live beside the decisions they lead to. Write together in real time, embed the live record, and turn what a meeting decided into proposals and action items." items={KNOWLEDGE} />;
}

function WorkBand() {
  return <FeatureBand id="work" name="Work" title="Turn decisions into work that ships." lead="Every task knows the decision it carries out, and every decision shows how far its work has come. Plan in projects and cycles, link the code that ships it, and let anyone ask why it is there." items={WORK} />;
}

function IntelligenceBand() {
  return <FeatureBand id="intelligence" name="Intelligence" title="Read the record so you do not have to." lead="Commons summarizes what changed, answers questions and drafts decisions from your own record, and checks new decisions against the ones you already made. Every claim links to its source, and it only ever reads what the person asking can read." items={INTELLIGENCE}>
    <div className="mt-14 border-y-2 border-text-primary py-8">
      <h3 className="font-serif text-[25px] leading-[1.3]">What is sent, and under which terms</h3>
      <dl className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-3">
        {AI_TERMS.map((section) => <div key={section.title}>
          <dt className="font-semibold">{section.title}</dt>
          <dd className="mt-1.5 text-pretty text-[1.03125rem]">{section.text}</dd>
        </div>)}
      </dl>
      <p className="mt-8 max-w-[80ch] text-pretty text-[1.03125rem]">Commons runs on Google&apos;s free tier today, so every AI feature is free: up to {USER_PER_DAY} requests a day for each person and {WORKSPACE_PER_DAY} for each workspace. Answers are saved briefly so they can be reused, then deleted within two days; check results stay on the decisions they compare; the usage log keeps counts only. <Link href="/privacy" className={underlined}>How AI uses your data</Link></p>
    </div>
  </FeatureBand>;
}

function EnterpriseBand() {
  return <FeatureBand id="enterprise" name="Enterprise" title="Ready for a larger team." lead="Commons fits how a bigger company works: people in teams, rights you can narrow or widen, partners who see only what you share, and a record of every admin change. All of it is part of Commons, at no cost while it is in early access." items={ENTERPRISE}>
    <p className="mt-12 flex flex-wrap gap-x-8 gap-y-3">
      <Link href="/security#enterprise" className={`${underlined} py-2.5`}>How sign-in, tokens and webhooks are secured</Link>
      <Link href="/developers" className={`${underlined} py-2.5`}>Read the API and webhook documentation</Link>
    </p>
  </FeatureBand>;
}

export default function Features() {
  return <div className="text-lg leading-[1.5]">
    <PageHero title="Everything a team needs to keep its reasoning." phrases={["Everything a team", "needs to keep", "its reasoning."]} below={<nav aria-label="On this page" className="mt-10 flex flex-wrap gap-x-7 border-t border-reveal pt-4 text-[17px]">
      {SECTIONS.map((pillar) => <a key={pillar.id} href={`#${pillar.id}`} className={`${underlined} py-2.5`}>{pillar.name}</a>)}
    </nav>}>
      <p>From the first discussion to the finalized decision, and back to it when it is time to check. Here is what each part of Commons does today.</p>
    </PageHero>

    {PILLARS.map((pillar, index) => <Fragment key={pillar.id}>{index === 2 ? <DepthBand /> : null}{index === 3 ? <><RealTimeBand /><KnowledgeBand /><WorkBand /><IntelligenceBand /><EnterpriseBand /></> : null}<section id={pillar.id} aria-labelledby={`${pillar.id}-title`} className={`${wrap} ${room} grid scroll-mt-4 items-center gap-x-16 gap-y-10 ${index % 2 ? "lg:grid-cols-[1.2fr_1fr]" : "lg:grid-cols-[1fr_1.2fr]"}`}>
      <div className={index % 2 ? "lg:order-2" : ""}>
        <p className={`${label} mb-3`}>{pillar.name}</p>
        <h2 id={`${pillar.id}-title`} className={sectionTitle}>{pillar.title}</h2>
        <div className="mt-9 grid gap-x-10 gap-y-7 sm:grid-cols-2">
          {pillar.items.map((item) => <Card key={item.title} compact icon={item.icon} title={item.title}>{item.body}</Card>)}
        </div>
        {pillar.more ? <p className="mt-8"><Link href={pillar.more.href} className={underlined}>{pillar.more.text}</Link></p> : null}
      </div>
      <div className={index % 2 ? "lg:order-1" : ""}><ProductShot name={pillar.shot} alt={pillar.alt} eager={index === 0} /></div>
    </section></Fragment>)}

    <Closing title="Free while Commons is in early access.">
      <Link href="/register" className={creamButton}>Start a workspace</Link>
      <Link href="/roadmap" className={`${underlined} py-3 text-[17px]`}>See the roadmap</Link>
    </Closing>
  </div>;
}
