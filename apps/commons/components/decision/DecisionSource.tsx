import { Quote } from "lucide-react";
import Link from "next/link";

import { SectionLabel } from "@/components/ui/Canopy";

// Where a promoted decision came from (signature depth FRD, F1 step 4,
// FR-1 to FR-3): "From a comment by …", the quoted text kept from the moment
// it was promoted, and a link back. A deleted comment keeps the quote and
// says so instead of linking.

export type DecisionSourceValue = {
  quote: string;
  comment: { id: string; createdAt: Date | string; authorLabel: string } | null;
} | null | undefined;

export function DecisionSource({ workspaceId, discussionId, source }: { workspaceId: string; discussionId: string | null; source: DecisionSourceValue }) {
  if (!source) return null;
  const comment = source.comment;
  const at = comment ? new Date(comment.createdAt) : null;
  return <section aria-labelledby="decision-source-heading" className="mt-7">
    <SectionLabel as="h2" id="decision-source-heading">Source</SectionLabel>
    <figure className="mt-2.5 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
      <figcaption className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-muted">
        <Quote size={13} aria-hidden="true" />
        {comment && at
          ? <>From a comment by <strong className="font-semibold text-text-primary">{comment.authorLabel}</strong> · <time dateTime={at.toISOString()}>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(at)}</time></>
          : <span>From a comment · The comment was deleted</span>}
      </figcaption>
      <blockquote className="mt-2 border-l-2 border-brand-link pl-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-text-secondary">{source.quote}</blockquote>
      {comment && discussionId
        ? <Link href={`/workspace/${workspaceId}/discussions/${discussionId}#comment-${comment.id}`} className="mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-brand-link hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">View the comment</Link>
        : null}
    </figure>
  </section>;
}
