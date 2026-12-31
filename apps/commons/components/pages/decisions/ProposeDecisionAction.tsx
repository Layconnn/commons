"use client";

import { Gavel } from "lucide-react";
import { useRouter } from "next/navigation";

import { pageProposeHref, PAGE_QUOTE_MAX, proposalQuote } from "./decisionCopy";

// "Propose decision" from a selection or a block (knowledge FRD, F7 step 2,
// FR-30): opens the proposal form over the page with the page, block and quote
// in the address (?fromPage=&block=&quote=), so a reload keeps it. Any reader
// may propose, also on Locked pages. The form (PageProposeDialog, in
// PageDecisions) warns on private pages; isPrivate is passed so the action can
// say so before the form opens.
//
// In the formatting bar the quote is the selection (1 to 1,000 characters);
// from a block's handle it is the block's text, cut to fit. `role="menuitem"`
// when it sits in the block menu.
export type ProposeDecisionActionProps = {
  workspaceId: string;
  pageId: string;
  blockId: string | null;
  quote: string;
  isPrivate: boolean;
  onDone?: () => void;
  from?: "selection" | "block";
  role?: "menuitem";
};

export function ProposeDecisionAction({ workspaceId, pageId, blockId, quote, isPrivate, onDone, from = onDone ? "block" : "selection", role }: ProposeDecisionActionProps) {
  const router = useRouter();
  const text = proposalQuote(quote, from);
  const problem = !blockId ? "Select text inside one block to propose a decision."
    : !text ? (quote.trim() ? `Select up to ${PAGE_QUOTE_MAX.toLocaleString("en")} characters to propose a decision.` : "Select some text to propose a decision.")
      : null;
  const hint = problem ?? (isPrivate ? "Propose a decision from this selection. The decision and the quote will be visible to the workspace." : "Propose a decision from this selection");

  return <button
    type="button"
    role={role}
    disabled={Boolean(problem)}
    aria-disabled={problem ? true : undefined}
    title={hint}
    onMouseDown={(event) => event.preventDefault()}
    onClick={() => {
      if (!blockId || !text) return;
      router.push(pageProposeHref(workspaceId, pageId, blockId, text), { scroll: false });
      onDone?.();
    }}
    className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[0.8125rem] font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-55"
  >
    <Gavel size={15} aria-hidden="true" className="shrink-0 text-brand-link" />
    Propose decision
  </button>;
}
