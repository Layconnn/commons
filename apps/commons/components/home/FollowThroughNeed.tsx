import Link from "next/link";
import { CalendarClock, ClipboardCheck, MessageCircleQuestion } from "lucide-react";

import { ButtonLink } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { formatDay } from "@/lib/follow-through-dates";

// Needs you items for follow-through (signature depth FRD, F8, F9, FR-23,
// FR-27; TDD, Background work): a revisit or an outcome review due on a
// decision the member owns, or a question they asked that has replies. They
// leave when the revisit or outcome is recorded, or the question answered.

export type FollowThroughNeedItem = {
  id: string;
  kind: "REVISIT" | "OUTCOME_REVIEW" | "QUESTION";
  workspace: { id: string; name: string };
  title: string;
  discussionId: string | null;
  decisionId: string | null;
  at: Date | string;
  excerpt?: string | null;
  replyToCommentId?: string | null;
};

export const isFollowThroughNeed = <T extends { kind: string }>(item: T): item is T & FollowThroughNeedItem =>
  item.kind === "REVISIT" || item.kind === "OUTCOME_REVIEW" || item.kind === "QUESTION";

export function followThroughHref(item: FollowThroughNeedItem) {
  const base = `/workspace/${item.workspace.id}`;
  if (item.kind === "QUESTION") return `${base}/discussions/${item.discussionId ?? ""}${item.replyToCommentId ? `#comment-${item.replyToCommentId}` : ""}`;
  return `${base}/decisions/${item.decisionId ?? ""}`;
}

// The line under the title: why it is here.
export function followThroughReason(item: FollowThroughNeedItem) {
  if (item.kind === "REVISIT") return `Time to revisit · due ${formatDay(item.at)}`;
  if (item.kind === "OUTCOME_REVIEW") return `How did it go? · outcome review due ${formatDay(item.at)}`;
  return "Your question has replies · mark one as the answer";
}

const ICONS = {
  REVISIT: CalendarClock,
  OUTCOME_REVIEW: ClipboardCheck,
  QUESTION: MessageCircleQuestion,
} as const;

const ACTION = { REVISIT: "Revisit", OUTCOME_REVIEW: "Review outcome", QUESTION: "Open question" } as const;

export function FollowThroughNeed({ item }: { item: FollowThroughNeedItem }) {
  const Icon = ICONS[item.kind];
  const href = followThroughHref(item);
  return <article className="canopy-lift canopy-rise flex min-w-0 flex-wrap items-center gap-3.5 rounded-2xl border border-border-subtle bg-surface p-5 !py-4 shadow-card sm:px-[22px]">
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-attention-soft text-attention-text"><Icon size={17} /></span>
    <span className="min-w-0 flex-[1_1_16rem]">
      <Link href={href} className="block wrap-anywhere text-[0.9375rem] font-medium text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.title}</Link>
      <span className="mt-0.5 block text-[0.8125rem] text-text-muted">{followThroughReason(item)} · {item.workspace.name}</span>
      {item.kind === "QUESTION" && item.excerpt ? <span className="mt-1.5 block wrap-anywhere border-l-2 border-callout-line pl-3 text-[0.8125rem] text-text-secondary">{item.excerpt}</span> : null}
    </span>
    {item.kind === "QUESTION" ? null : <StatusPill tone="attention">Due</StatusPill>}
    <ButtonLink href={href} variant="secondary">{ACTION[item.kind]}</ButtonLink>
  </article>;
}
