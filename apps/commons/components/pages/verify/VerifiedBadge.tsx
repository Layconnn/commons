"use client";

import { BadgeCheck, CircleAlert, PencilLine } from "lucide-react";

import type { PageMeta, PageVerification } from "@repo/validators/page";
import { StatusPill } from "@/components/ui/Canopy";
import { BADGE_COPY, editedSinceVerified, formatDay, verifiedBadge } from "@/lib/pages/labels";

// The verification badge (knowledge FRD, FR-59 to FR-61): "Verified by Ada ·
// until 3 Apr 2027" while it holds, "Needs review" to everyone from the
// expiry day in the owner's time zone until verified again or removed, and
// "Edited since verified by N people" when others changed it since. Colour is
// never the only signal: each pill has its words and an icon. Live: the page
// meta refetches on page.changed and page.content, so the badge follows
// verifications, removals, the sweep's due notice and new editors.
export type VerifiedBadgeProps = { page: PageMeta };

export function VerificationPills({ verification }: { verification: PageVerification }) {
  const edited = editedSinceVerified(verification.editedSinceBy);
  return <>
    {verification.expired
      ? <StatusPill tone="attention">
        <CircleAlert size={13} aria-hidden="true" />
        <span>{BADGE_COPY.needsReview}</span>
        <span className="sr-only">. Verified by {verification.verifiedByLabel} until {formatDay(verification.verifiedUntil)}</span>
      </StatusPill>
      : <StatusPill tone="decided" className="max-w-full">
        <BadgeCheck size={13} aria-hidden="true" />
        <span className="wrap-anywhere">{verifiedBadge(verification.verifiedByLabel, verification.verifiedUntil)}</span>
      </StatusPill>}
    {edited ? <StatusPill tone="neutral"><PencilLine size={13} aria-hidden="true" /><span>{edited}</span></StatusPill> : null}
  </>;
}

export function VerifiedBadge({ page }: VerifiedBadgeProps) {
  if (!page.verification || page.access === "PRIVATE") return null;
  return <VerificationPills verification={page.verification} />;
}
