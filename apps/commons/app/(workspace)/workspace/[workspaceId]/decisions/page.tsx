"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

// With no record chosen, the space beside the list explains what it holds.
// On narrower screens the list alone is the page (decisions/layout.tsx).
export default function DecisionsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <section aria-labelledby="pick-decision-heading" className="canopy-rise max-w-[60ch] py-2">
    <h2 id="pick-decision-heading" className="type-section-title m-0">Pick a decision</h2>
    <p className="mt-2 leading-relaxed text-text-secondary">Each record keeps the question, the outcome, why it was chosen and who reviewed it. Proposals start from a discussion.</p>
    <Link href={`/workspace/${workspaceId}/discussions`} className="mt-3 inline-flex min-h-9 items-center font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">Browse discussions</Link>
  </section>;
}
