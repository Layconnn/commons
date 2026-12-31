import { Quote } from "lucide-react";
import Link from "next/link";

import type { MemberRef, TaskSource } from "@repo/validators/task";
import type { WhyChain, WhySource } from "@repo/validators/why";
import { UserAvatar } from "@/components/common/UserAvatar";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { STATUS_LABELS, deliveryChipLabel } from "@/lib/work/labels";

// One "Why is this here?" chain (work FRD, F3.2, F14.2; FR-56, FR-57): the
// decision a task serves (number, question, status, outcome once decided,
// owner, decided date, a rationale excerpt and delivery progress), where the
// decision came from, and the task's own source. Private sources arrive from
// the server with a generic title and no link (NFR-14). Shared by the task's
// Why panel and the lookup page.

type Decision = NonNullable<WhyChain["decision"]>;

export const DECISION_STATUS_WORDS: Record<Decision["status"], string> = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" };
const STATUS_TONES: Record<Decision["status"], StatusTone> = { PROPOSED: "proposal", DECIDED: "decided", SUPERSEDED: "replaced" };

const SOURCE_WORDS: Record<WhySource["kind"], string> = { discussion: "Discussion", comment: "Comment", message: "Message", poll: "Poll", page: "Page" };

const linkClass = "font-medium text-brand-link underline-offset-4 hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";
const termClass = "font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-muted";

export function whyDate(value: Date | string): string {
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

export function decisionTitle(decision: Pick<Decision, "number">): string {
  return decision.number !== null ? `Decision ${decision.number}` : "Decision";
}

export function Person({ person, none = "No one" }: { person: MemberRef | null; none?: string }) {
  if (!person) return <span className="text-text-muted">{none}</span>;
  return <span className="inline-flex min-w-0 items-center gap-1.5">
    <UserAvatar name={person.label} photo={person.avatarKey} className="size-5 shrink-0 text-[9px]" />
    <span className="min-w-0 truncate">{person.label}{person.member ? "" : " (former member)"}</span>
  </span>;
}

// "2 of 5 tasks done", with a bar for sighted readers; "Delivered" when done.
export function DeliveryProgress({ delivery }: { delivery: Decision["delivery"] }) {
  const counted = Math.max(0, delivery.total - delivery.canceled);
  const percent = delivery.delivered ? 100 : counted ? Math.round((delivery.done / counted) * 100) : 0;
  const text = delivery.delivered ? deliveryChipLabel(delivery)
    : delivery.total ? `${delivery.done} of ${delivery.total} ${delivery.total === 1 ? "task" : "tasks"} done` : deliveryChipLabel(delivery);
  return <span className="flex min-w-0 items-center gap-2">
    <span aria-hidden="true" className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-active">
      <span className={`block h-full rounded-full ${delivery.delivered ? "bg-live" : "bg-brand-link"}`} style={{ width: `${percent}%` }} />
    </span>
    <span>{text}</span>
  </span>;
}

function SourceValue({ word, title, href }: { word: string; title: string; href: string | null }) {
  return <span className="min-w-0 wrap-anywhere">
    <span className="text-text-muted">{word} · </span>
    {href ? <Link href={href} className={linkClass}>{title}</Link> : <span>{title}</span>}
  </span>;
}

function taskSourceHref(workspaceId: string, source: TaskSource): string | null {
  const base = `/workspace/${workspaceId}`;
  switch (source.kind) {
    case "FOLLOW_UP": return source.decisionId ? `${base}/decisions/${source.decisionId}` : null;
    case "ACTION_ITEM": return source.readable && source.pageId ? `${base}/pages/${source.pageId}${source.blockId ? `#b-${source.blockId}` : ""}` : null;
    case "MESSAGE": return source.readable && source.conversationId ? `${base}/c/${source.conversationId}${source.messageId ? `?m=${source.messageId}` : ""}` : null;
    case "COMMENT": return source.readable && source.discussionId ? `${base}/discussions/${source.discussionId}${source.commentId ? `#comment-${source.commentId}` : ""}` : null;
  }
}

export function TaskSourceLine({ workspaceId, source }: { workspaceId: string; source: TaskSource }) {
  const href = taskSourceHref(workspaceId, source);
  const value = source.kind === "FOLLOW_UP"
    ? <span>A follow-up of {href ? <Link href={href} className={linkClass}>the decision</Link> : "the decision"}</span>
    : <SourceValue word={source.kind === "ACTION_ITEM" ? "Action item" : source.kind === "MESSAGE" ? "Message" : "Comment"} title={source.title} href={href} />;
  return <div className="min-w-0">
    <dt className={termClass}>This task came from</dt>
    <dd className="m-0 mt-1 text-sm text-text-primary">{value}</dd>
    {source.quote ? <dd className="m-0 mt-2 flex gap-2 border-l-2 border-border pl-3 text-sm leading-6 text-text-secondary">
      <Quote size={13} aria-hidden="true" className="mt-1 shrink-0 text-text-muted" />
      <q className="min-w-0 whitespace-pre-wrap wrap-anywhere">{source.quote}</q>
    </dd> : null}
  </div>;
}

// The decision card of a chain. `headingLevel` keeps the outline right where
// it is placed (h3 in the task panel and under a lookup match).
export function DecisionCard({ workspaceId, decision, source, headingLevel = 3 }: { workspaceId: string; decision: Decision; source: WhySource | null; headingLevel?: 3 | 4 }) {
  const Heading = headingLevel === 3 ? "h3" : "h4";
  const href = `/workspace/${workspaceId}/decisions/${decision.id}`;
  return <div className="min-w-0 rounded-xl border border-border-subtle bg-surface p-4 shadow-card sm:p-5">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <StatusPill tone={STATUS_TONES[decision.status]}>{DECISION_STATUS_WORDS[decision.status]}</StatusPill>
      <span className="font-mono text-xs text-text-muted">{decisionTitle(decision)}</span>
    </div>
    <Heading className="m-0 mt-2 font-serif text-[1.25rem] leading-snug text-text-primary wrap-anywhere">
      <Link href={href} className="rounded-sm underline-offset-4 hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
        <span className="sr-only">{decisionTitle(decision)}, {DECISION_STATUS_WORDS[decision.status]}: </span>{decision.question}
      </Link>
    </Heading>
    {decision.outcome ? <p className="m-0 mt-2 text-sm leading-6 text-text-primary wrap-anywhere"><span className="font-semibold">Outcome: </span>{decision.outcome}</p> : null}
    {decision.excerpt ? <p className="m-0 mt-2 border-l-2 border-brand-link pl-3 text-sm leading-6 text-text-secondary wrap-anywhere">{decision.excerpt}</p> : null}
    <dl className="m-0 mt-4 grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div className="min-w-0">
        <dt className={termClass}>Owner</dt>
        <dd className="m-0 mt-1 text-text-primary"><Person person={decision.owner} none="No owner" /></dd>
      </div>
      <div className="min-w-0">
        <dt className={termClass}>Decided on</dt>
        <dd className="m-0 mt-1 text-text-primary">{decision.decidedAt ? <time dateTime={new Date(decision.decidedAt).toISOString()}>{whyDate(decision.decidedAt)}</time> : <span className="text-text-muted">Not yet</span>}</dd>
      </div>
      <div className="min-w-0">
        <dt className={termClass}>Delivery</dt>
        <dd className="m-0 mt-1 text-text-primary"><DeliveryProgress delivery={decision.delivery} /></dd>
      </div>
      {source ? <div className="min-w-0">
        <dt className={termClass}>Came from</dt>
        <dd className="m-0 mt-1 text-text-primary"><SourceValue word={SOURCE_WORDS[source.kind]} title={source.title} href={source.href} /></dd>
      </div> : null}
    </dl>
  </div>;
}

// A task line: key, title, status and assignee (F14.2).
export function WhyTaskLine({ task }: { task: NonNullable<WhyChain["task"]> }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
    <Link href={`/workspace/${task.workspaceId}/tasks/${encodeURIComponent(task.key)}`} className="inline-flex min-w-0 items-baseline gap-2 rounded-sm text-text-primary hover:text-brand-link focus-visible:outline-2 focus-visible:outline-focus-ring">
      <span className="shrink-0 font-mono text-xs text-text-muted">{task.key}</span>
      <span className="min-w-0 font-medium wrap-anywhere underline-offset-4 hover:underline">{task.title}</span>
    </Link>
    <span className="rounded-md border border-border-subtle px-1.5 py-px text-xs text-text-secondary"><span className="sr-only">Status: </span>{STATUS_LABELS[task.status]}</span>
    <span className="text-xs text-text-secondary"><span className="sr-only">Assignee: </span><Person person={task.assignee} /></span>
  </div>;
}
