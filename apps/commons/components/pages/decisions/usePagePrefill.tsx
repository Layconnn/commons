"use client";

import { FileText } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { UseFormReturn } from "react-hook-form";

import type { DecisionDraft } from "@/components/decision/decisionFields";
import { questionFromPageQuote, readPagePromotion, type PagePromotion } from "./decisionCopy";

// The proposal form's prefill from a page (CreateDecisionForm's H4 slot;
// knowledge FRD, F7 step 2, FR-30): ?fromPage=&block=&quote= names the page,
// the block and the quote. The form fills the question from the quote (up to
// 240 characters, keeping anything typed) and proposes with sourcePageId,
// sourcePageBlockId and sourceQuote instead of a discussion (a decision names
// exactly one source). The page is the only source on offer there, so it
// cannot be removed from the form; closing the form drops it.

export type PagePrefill = PagePromotion & {
  // What the proposal sends in place of sourceDiscussionId.
  input: { sourcePageId: string; sourcePageBlockId: string; sourceQuote: string };
};

export function usePagePrefill(workspaceId: string, params: Pick<URLSearchParams, "get"> | null, form: UseFormReturn<DecisionDraft>, onPrefill?: () => void): PagePrefill | null {
  void workspaceId;
  const fromPage = params?.get("fromPage") ?? null;
  const block = params?.get("block") ?? null;
  const quoteParam = params?.get("quote") ?? null;
  const parsed = useMemo(
    () => readPagePromotion({ get: (key: string) => (key === "fromPage" ? fromPage : key === "block" ? block : key === "quote" ? quoteParam : null) }),
    [fromPage, block, quoteParam],
  );

  // Fill and open once per source in the address.
  const filled = useRef<string | null>(null);
  useEffect(() => {
    if (!parsed) return;
    const key = `${parsed.pageId}:${parsed.blockId}:${parsed.quote}`;
    if (filled.current === key) return;
    filled.current = key;
    if (!form.getValues("question").trim()) form.setValue("question", questionFromPageQuote(parsed.quote), { shouldDirty: true });
    onPrefill?.();
    requestAnimationFrame(() => form.setFocus("question"));
  }, [parsed, form, onPrefill]);

  return useMemo(() => (parsed
    ? { ...parsed, input: { sourcePageId: parsed.pageId, sourcePageBlockId: parsed.blockId, sourceQuote: parsed.quote } }
    : null), [parsed]);
}

// Above the form's fields: the quote the decision keeps, and where it came from.
export function PageSourceQuote({ source, pageTitle }: { source: PagePrefill; pageTitle?: string }) {
  return <div className="flex min-w-0 items-start gap-3 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
    <FileText size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
    <figure className="m-0 min-w-0 flex-1 text-sm">
      <figcaption className="text-xs text-text-muted">{pageTitle ? <>From page <span className="font-medium text-text-secondary">{pageTitle}</span></> : "From a page"} · the decision is embedded after this text</figcaption>
      <blockquote className="mt-1 line-clamp-6 whitespace-pre-line border-l-2 border-callout-line pl-3 text-text-primary wrap-anywhere">{source.quote}</blockquote>
    </figure>
  </div>;
}
