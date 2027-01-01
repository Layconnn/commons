import Link from "next/link";

import { itemActions, itemLayout, itemLead, itemTitle } from "@/components/home/styles";
import { ButtonLink } from "@/components/ui/Button";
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
  outcome?: string | null;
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

const ACTION = { REVISIT: "Revisit", OUTCOME_REVIEW: "Review outcome", QUESTION: "Open question" } as const;

// `band`: the first decision due another look, on coral at the top of Home. It
// is there because the team chose the day, so it says "Time to revisit": nothing
// reopens by itself yet.
export function FollowThroughNeed({ item, band = false }: { item: FollowThroughNeedItem; band?: boolean }) {
  const href = followThroughHref(item);
  const reason = `${followThroughReason(item)} · ${item.workspace.name}`;
  const link = <Link href={href} className="decoration-1 underline-offset-4 hover:underline">{item.title}</Link>;
  if (band) {
    return <article className="on-coral min-w-0 bg-attention px-5 pb-7 pt-6 text-on-attention sm:px-7">
      <p className="m-0 font-semibold wrap-anywhere">{reason}</p>
      <h3 className="type-section-title m-0 mt-2 text-balance text-[1.75rem] leading-[1.18] text-on-attention wrap-anywhere sm:text-[2rem]">{link}</h3>
      {item.outcome ? <p className="m-0 mt-2.5 max-w-[58ch] text-[1.0625rem] wrap-anywhere">{item.outcome}</p> : null}
      <Link href={href} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-sm bg-on-attention px-[18px] font-semibold text-stone hover:underline">{ACTION[item.kind]}</Link>
    </article>;
  }
  return <article className={itemLayout}>
    <div className="min-w-0">
      <p className={itemLead}>{reason}</p>
      <h3 className={itemTitle}>{link}</h3>
      {item.kind === "QUESTION" && item.excerpt ? <blockquote className="m-0 mt-2 max-w-[60ch] wrap-anywhere">&ldquo;{item.excerpt}&rdquo;</blockquote> : null}
      {item.kind !== "QUESTION" && item.outcome ? <p className="m-0 mt-2 max-w-[60ch] wrap-anywhere">{item.outcome}</p> : null}
    </div>
    <div className={itemActions}><ButtonLink href={href} variant="secondary">{ACTION[item.kind]}</ButtonLink></div>
  </article>;
}
