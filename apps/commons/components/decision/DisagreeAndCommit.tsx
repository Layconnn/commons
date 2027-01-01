"use client";

import { Markdown } from "@/components/common/Markdown";
import { rows } from "@/components/decision/recordStyles";
import { DISSENT_BODY_MAX, DISSENT_BODY_MIN } from "@repo/validators/dissent";

// "Disagree and commit" (signature depth FRD, F3, FR-9, FR-10): a reviewer
// can go along with a proposal while putting their disagreement on the
// record. It counts as an approval; the reason is 10 to 2,000 characters,
// like a dissent note.

export const DISAGREE_REASON_MIN = DISSENT_BODY_MIN;
export const DISAGREE_REASON_MAX = DISSENT_BODY_MAX;

// The message to show for a reason that is too short, or null when it is fine.
export function disagreeReasonProblem(reason: string) {
  const length = reason.trim().length;
  if (!length) return "Say why you disagree, so the record shows it.";
  if (length < DISAGREE_REASON_MIN) return `Say why in at least ${DISAGREE_REASON_MIN} characters.`;
  return null;
}

type Position = { reviewerId: string | null; reviewerLabel: string; state: string; note: string | null; createdAt: Date | string };

// Who agreed and who disagreed and committed, before and after finalizing
// (FR-10). Withdrawn and waiting reviewers are in neither list.
export function ReviewPositions({ reviews, finalized = false }: { reviews: Position[]; finalized?: boolean }) {
  const agreed = reviews.filter((review) => review.state === "APPROVED");
  const disagreed = reviews.filter((review) => review.state === "DISAGREE_COMMIT");
  if (!agreed.length && !disagreed.length) return null;
  const key = (review: Position) => `${review.reviewerId ?? review.reviewerLabel}-${review.createdAt.toString()}`;
  return <div className={`${finalized ? "mt-3" : "mt-4"} flex flex-col gap-4`}>
    <section aria-labelledby="agreed-heading" className="min-w-0">
      {/* Under "Who agreed", the names need no second heading to see. */}
      <h3 id="agreed-heading" className={finalized ? "sr-only" : "flex items-center gap-1.5 text-sm font-semibold text-text-primary"}>Agreed <span className="text-text-muted">({agreed.length})</span></h3>
      {agreed.length
        ? <ul aria-label="Agreed" className={`${finalized ? "" : "mt-1.5"} ${rows}`}>{agreed.map((review) => <li key={key(review)} className="py-2.5 text-base leading-[1.5] text-text-primary">{review.reviewerLabel}</li>)}</ul>
        : <p className="mt-1.5 text-xs text-text-muted">Nobody yet.</p>}
    </section>
    <section aria-labelledby="disagreed-heading" className="min-w-0">
      <h3 id="disagreed-heading" className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">Disagreed and committed <span className="text-text-muted">({disagreed.length})</span></h3>
      {disagreed.length
        ? <ul aria-label="Disagreed and committed" className="mt-2 space-y-2.5">{disagreed.map((review) => <li key={key(review)} className="text-sm">
          <p className="font-semibold text-text-primary">{review.reviewerLabel}</p>
          {review.note ? <div className="mt-0.5 wrap-anywhere border-l-2 border-attention pl-3 text-text-secondary"><Markdown text={review.note} /></div> : null}
        </li>)}</ul>
        : <p className="mt-1.5 text-xs text-text-muted">Nobody.</p>}
    </section>
  </div>;
}
