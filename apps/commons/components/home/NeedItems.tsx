"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { FollowThroughNeed, followThroughHref, followThroughReason, isFollowThroughNeed } from "@/components/home/FollowThroughNeed";
import { QuickReply, ReviewActions } from "@/components/home/HomeActions";
import { itemActions, itemLayout, itemLead, itemTitle } from "@/components/home/styles";
import { TaskNeedActions } from "@/components/pages/meeting/TaskNeedActions";
import { VerifyNeedActions } from "@/components/pages/verify/VerifyNeedActions";
import { ReminderNeedActions } from "@/components/scheduling/ReminderNeedActions";
import { Button, ButtonLink } from "@/components/ui/Button";
import { TaskNeedActions as WorkTaskNeedActions } from "@/components/work/tasks/TaskNeedActions";

// The items under "Needs you", on Home and in Catch me up (H6 FRD, FR-20): a
// list divided by lines, each with who it is from, what it is about and the
// actions that settle it (arch redesign FRD, FR-25, FR-26).

export type NeedItem = {
  id: string;
  kind: "REVIEW_REQUESTED" | "MENTION" | "REPLY" | "PROPOSAL_WAITING" | "OWN_PROPOSAL" | "REVISIT" | "OUTCOME_REVIEW" | "QUESTION"
    // Real time (H3 FR-24, FR-46).
    | "DIRECT_MESSAGE" | "MESSAGE_MENTION" | "REMINDER"
    // Knowledge (H4 FR-38, FR-60, FR-69).
    | "PAGE_MENTION" | "PAGE_REVIEW" | "PAGE_TASK"
    // Work (H5 FR-11).
    | "TASK";
  workspace: { id: string; name: string };
  title: string;
  actor: string | null;
  discussionId: string | null;
  decisionId: string | null;
  at: Date | string;
  notificationId: string | null;
  excerpt?: string | null;
  outcome?: string | null;
  rationale?: string | null;
  reviews?: { approved: number; requested: number } | null;
  decisionVersion?: number | null;
  replyToCommentId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  reminderId?: string | null;
  pageId?: string | null;
  blockId?: string | null;
  taskId?: string | null;
  taskKey?: string | null;
};

// The line above each title: why it is here, and since when.
export function needReason(item: NeedItem, now = Date.now()) {
  const who = item.actor ?? "Someone";
  const ago = timeAgo(item.at, now);
  switch (item.kind) {
    case "REVIEW_REQUESTED": return `${who} asked you to review this ${ago}`;
    case "MENTION": return `${who} mentioned you ${ago}`;
    case "REPLY": return `${who} replied to your discussion ${ago}`;
    case "PROPOSAL_WAITING": return `${who} proposed this ${ago}, and it needs a decision`;
    case "OWN_PROPOSAL": return `You proposed this ${ago}`;
    case "REVISIT": case "OUTCOME_REVIEW": case "QUESTION": return followThroughReason({ ...item, kind: item.kind });
    case "DIRECT_MESSAGE": return `${who} sent you a message ${ago}`;
    case "MESSAGE_MENTION": return `${who} mentioned you in a conversation ${ago}`;
    case "REMINDER": return `Your reminder, due ${ago}`;
    case "PAGE_MENTION": return `${who} mentioned you in a page ${ago}`;
    case "PAGE_REVIEW": return "A page you own needs review";
    // The time of these two is the day they are due, which the excerpt says.
    case "PAGE_TASK": return `${who} assigned you an action item in this page`;
    case "TASK": return `${who} assigned you a task`;
  }
}

export function needHref(item: NeedItem) {
  if (isFollowThroughNeed(item)) return followThroughHref(item);
  const base = `/workspace/${item.workspace.id}`;
  if (item.kind === "TASK" && item.taskId) return `${base}/tasks/${encodeURIComponent(item.taskKey ?? item.taskId)}`;
  if (item.conversationId) return `${base}/c/${item.conversationId}${item.messageId ? `?m=${item.messageId}` : ""}`;
  if (item.pageId) return `${base}/pages/${item.pageId}${item.blockId ? `#b-${item.blockId}` : ""}`;
  if (item.kind === "REMINDER" && !item.decisionId && !item.discussionId) return "/scheduled/reminders";
  return item.decisionId ? `${base}/decisions/${item.decisionId}` : `${base}/discussions/${item.discussionId ?? ""}`;
}

// Review progress in words: "1 of 2 approved", or that nobody was asked yet.
export function reviewProgress(reviews: NeedItem["reviews"]) {
  return reviews ? `${reviews.approved} of ${reviews.requested} approved` : "No reviewers yet";
}

type CardProps = { item: NeedItem; now: number; onDone: () => void };

function Lead({ item, now }: { item: NeedItem; now: number }) {
  return <p className={itemLead} suppressHydrationWarning>{needReason(item, now)} · {item.workspace.name}</p>;
}

function Title({ item, onOpen }: { item: NeedItem; onOpen?: () => void }) {
  return <h3 className={itemTitle}><Link href={needHref(item)} onClick={onOpen} className="decoration-1 underline-offset-4 hover:underline">{item.title}</Link></h3>;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-sm font-semibold text-text-secondary">{label}</dt>
    <dd className="m-0 mt-0.5 max-w-[60ch] wrap-anywhere">{children}</dd>
  </div>;
}

// A proposal someone asked the member to review, one waiting for the member to
// decide, or the member's own.
function ProposalNeed({ item, now, onDone, answer }: CardProps & { answer?: ReviewAnswering }) {
  const review = item.kind === "REVIEW_REQUESTED";
  // The viewer is still pending, so one answer short of everyone is theirs.
  const last = review && !answer?.answered && item.reviews && item.reviews.requested > 1 && item.reviews.approved === item.reviews.requested - 1;
  return <article className={itemLayout}>
    <div className="min-w-0">
      <Lead item={item} now={now} />
      <Title item={item} onOpen={onDone} />
      {item.outcome || item.rationale ? <dl className="m-0 mt-4 grid gap-x-10 gap-y-3 @3xl:grid-cols-2">
        {item.outcome ? <Detail label="Outcome">{item.outcome}</Detail> : null}
        {item.rationale ? <Detail label="Why">{item.rationale}</Detail> : null}
      </dl> : null}
      {answer?.answered ? null : <p className={`m-0 text-text-secondary ${item.outcome || item.rationale ? "mt-3" : "mt-2"}`}>{reviewProgress(item.reviews)}{last ? ". Yours is the last review." : "."}</p>}
    </div>
    {review && item.decisionId && item.decisionVersion
      ? <ReviewActions
        workspaceId={item.workspace.id} decisionId={item.decisionId} version={item.decisionVersion} href={needHref(item)} title={item.title}
        answered={answer?.answered ?? false} onAnswered={answer?.onAnswered} decide={answer?.decide ?? false}
      />
      : <div className={itemActions}>
        <ButtonLink href={needHref(item)} onClick={onDone} variant={item.kind === "OWN_PROPOSAL" ? "secondary" : "primary"}>{review ? "Review" : item.kind === "OWN_PROPOSAL" ? "Open" : "Open decision"}</ButtonLink>
      </div>}
  </article>;
}

// Somebody's own words are quoted; anything else is a plain line.
const QUOTED: ReadonlySet<NeedItem["kind"]> = new Set(["MENTION", "REPLY", "DIRECT_MESSAGE", "MESSAGE_MENTION"]);

const openLabel = (item: NeedItem) => item.conversationId ? "Open conversation" : item.pageId ? "Open page" : item.kind === "TASK" ? "Open task" : item.decisionId ? "Open decision" : item.discussionId ? "Open discussion" : "Open reminders";

// A mention, a reply, a message, a page, a task or a reminder: the words
// themselves, so most can be settled here.
function ConversationNeed({ item, now, onDone, doneDisabled }: CardProps & { doneDisabled: boolean }) {
  const reply = item.discussionId && item.kind !== "REMINDER" ? item.discussionId : null;
  return <article className={`grid min-w-0 gap-x-8 gap-y-4 border-b border-border py-7 ${reply ? "" : "@3xl:grid-cols-[minmax(0,1fr)_auto] @3xl:items-end"}`}>
    <div className="min-w-0">
      <Lead item={item} now={now} />
      <Title item={item} onOpen={onDone} />
      {item.excerpt
        ? QUOTED.has(item.kind)
          ? <blockquote className="m-0 mt-2 max-w-[60ch] wrap-anywhere">&ldquo;{item.excerpt}&rdquo;</blockquote>
          : <p className="m-0 mt-2 max-w-[60ch] wrap-anywhere">{item.excerpt}</p>
        : null}
    </div>
    {reply ? <QuickReply discussionId={reply} parentCommentId={item.replyToCommentId ?? null} actor={item.actor} onReplied={onDone} /> : null}
    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
      <ButtonLink href={needHref(item)} onClick={onDone} variant="secondary">{openLabel(item)}</ButtonLink>
      {/* H3 slots (needs actions): real-time rows replace their own placeholder with one line. */}
      {item.kind === "REMINDER" && item.reminderId ? <ReminderNeedActions reminderId={item.reminderId} title={item.title} /> : null}
      {/* /H3 slots */}
      {/* H4 slots (needs actions): knowledge rows replace their own placeholder with one line. */}
      {item.kind === "PAGE_REVIEW" && item.pageId ? <VerifyNeedActions pageId={item.pageId} title={item.title} /> : null}
      {item.kind === "PAGE_TASK" && item.taskId ? <TaskNeedActions taskId={item.taskId} title={item.title} /> : null}
      {/* /H4 slots */}
      {/* H5 slots (needs actions): work rows fill their own component's body. */}
      {item.kind === "TASK" && item.taskId ? <WorkTaskNeedActions workspaceId={item.workspace.id} taskId={item.taskId} title={item.title} /> : null}
      {/* /H5 slots */}
      {item.notificationId ? <Button variant="ghost" aria-label={`Mark done: ${item.title}`} disabled={doneDisabled} onClick={onDone} icon={<Check size={15} aria-hidden="true" />}>Done</Button> : null}
    </div>
  </article>;
}

type ReviewAnswering = { answered: boolean; onAnswered: () => void; decide: boolean };

// One item in the shape its kind calls for.
function NeedRow({ item, now, onDone, doneDisabled, answer, band }: CardProps & { doneDisabled: boolean; answer?: ReviewAnswering; band: boolean }) {
  if (item.kind === "REVIEW_REQUESTED" || item.kind === "PROPOSAL_WAITING") return <ProposalNeed item={item} now={now} onDone={onDone} answer={answer} />;
  if (item.kind === "OWN_PROPOSAL") return <ProposalNeed item={item} now={now} onDone={() => {}} />;
  if (isFollowThroughNeed(item)) return <FollowThroughNeed item={item} band={band} />;
  return <ConversationNeed item={item} now={now} onDone={onDone} doneDisabled={doneDisabled} />;
}

type Kept = { item: NeedItem; index: number };
const sameAsk = (a: NeedItem, b: NeedItem) => a.decisionVersion === b.decisionVersion && new Date(a.at).getTime() === new Date(b.at).getTime();

// An answered review leaves the server's list at once. Keep it where it was
// until the page is left, so the answer can be read and changed (FR-26). Being
// asked again, after an edit or by a new request, puts the fresh one in its place.
function useAnsweredReviews(items: NeedItem[]) {
  const [kept, setKept] = useState<Kept[]>([]);
  const current = kept.filter((entry) => !items.some((item) => item.kind === "REVIEW_REQUESTED" && item.decisionId === entry.item.decisionId && !sameAsk(item, entry.item)));
  if (current.length !== kept.length) setKept(current);

  const isKept = (item: NeedItem) => current.some((entry) => entry.item.decisionId === item.decisionId);
  // For someone who can decide it, the proposal comes back as waiting for a
  // decision: one row says both.
  const waits = (item: NeedItem) => items.some((other) => other.kind === "PROPOSAL_WAITING" && other.decisionId === item.decisionId);
  const shown = items.filter((item) => !(item.kind === "PROPOSAL_WAITING" && isKept(item)));
  for (const entry of [...current].sort((a, b) => a.index - b.index)) {
    if (!shown.some((item) => item.id === entry.item.id)) shown.splice(Math.min(entry.index, shown.length), 0, entry.item);
  }
  const answering = (item: NeedItem): ReviewAnswering | undefined => item.kind === "REVIEW_REQUESTED" ? {
    answered: isKept(item),
    decide: waits(item),
    onAnswered: () => {
      const index = shown.findIndex((other) => other.id === item.id);
      setKept((list) => [...list.filter((entry) => entry.item.decisionId !== item.decisionId), { item, index }]);
    },
  } : undefined;
  return { shown, answering };
}

// `band`: the first decision due another look leads the list, on coral.
export function NeedList({ items, now, onDone, doneDisabled, band = false, empty = null }: {
  items: NeedItem[];
  now: number;
  onDone: (item: NeedItem) => void;
  doneDisabled: boolean;
  band?: boolean;
  empty?: ReactNode;
}) {
  const { shown, answering } = useAnsweredReviews(items);
  const first = band ? shown.find((item) => item.kind === "REVISIT") : undefined;
  const ordered = first ? [first, ...shown.filter((item) => item !== first)] : shown;
  if (!ordered.length) return empty;
  return <ul aria-label="Needs you" className="canopy-stagger m-0 list-none p-0">
    {ordered.map((item) => <li key={item.id} className="@container min-w-0">
      <NeedRow item={item} now={now} onDone={() => onDone(item)} doneDisabled={doneDisabled} answer={answering(item)} band={item === first} />
    </li>)}
  </ul>;
}
