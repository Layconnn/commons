import Link from "next/link";

// A proposal still open, in the thread where it was made (arch redesign FRD,
// FR-28). Mint with forest words in both themes. It leaves once the decision is
// finalized or replaced; the list beside the thread keeps it. Answering it stays
// on the record, where the reasons are.
export function ProposalCard({ workspaceId, decision, fromMessage = false }: {
  workspaceId: string;
  decision: { id: string; question: string };
  // Promoted from the message it sits under.
  fromMessage?: boolean;
}) {
  const titleId = `proposal-${decision.id}`;
  return <section aria-labelledby={titleId} className="on-mint canopy-rise mb-[30px] mt-2 bg-mint px-5 pb-[26px] pt-6 text-on-mint sm:px-7">
    <p className="m-0 mb-1.5 font-semibold">{fromMessage ? "A decision was proposed from this message" : "A decision was proposed in this discussion"}</p>
    <h3 id={titleId} className="m-0 mb-2 font-serif text-[1.6875rem] leading-[1.2] tracking-[-0.01em] text-on-mint wrap-anywhere">{decision.question}</h3>
    <p className="m-0 mb-[18px] max-w-[58ch]">It is still open. Read its reasons, and see who has answered.</p>
    <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="inline-flex min-h-11 items-center rounded-sm bg-on-mint px-[18px] font-semibold text-stone underline-offset-4 hover:underline">Open the proposal</Link>
  </section>;
}
