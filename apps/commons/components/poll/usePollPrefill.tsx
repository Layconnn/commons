"use client";

import { ChartColumnBig, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import type { DecisionDraft } from "@/components/decision/decisionFields";
import { usePollConvertDraft } from "@/hooks/usePoll";

// Converting a discussion poll (FRD F10 step 4, FR-39): the poll card links
// to the discussion's proposal form with ?fromPoll=<id>. The form fills the
// question, the leading option as the outcome and the other options with
// their votes as the alternatives, then proposes with sourcePollId instead
// of the discussion (a decision names exactly one source).

const POLL_ID = /^c[a-z0-9]{20,32}$/;

export type PollPrefill = {
  pollId: string;
  workspaceId: string;
  form: UseFormReturn<DecisionDraft>;
  remove: () => void;
};

// The poll named in the address, until the member removes it. The draft is
// loaded by PollSourceNote, which renders only while a poll is linked.
export function usePollPrefill(workspaceId: string, params: Pick<URLSearchParams, "get"> | null, form: UseFormReturn<DecisionDraft>, onPrefill?: () => void): PollPrefill | null {
  const fromPoll = params?.get("fromPoll") ?? null;
  const pollId = fromPoll && POLL_ID.test(fromPoll) ? fromPoll : null;
  const [removed, setRemoved] = useState<string | null>(null);
  const active = pollId && removed !== pollId ? pollId : null;

  // Open the form once per poll in the address.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!active || opened.current === active) return;
    opened.current = active;
    onPrefill?.();
  }, [active, onPrefill]);

  if (!active) return null;
  return { pollId: active, workspaceId, form, remove: () => setRemoved(active) };
}

// The source panel above the form's fields.
export function PollSourceNote({ source, disabled }: { source: PollPrefill; disabled?: boolean }) {
  const { pollId, workspaceId, form } = source;
  const draft = usePollConvertDraft(workspaceId, pollId);
  const filled = useRef<string | null>(null);

  // Fill once per poll, keeping anything the member already typed.
  useEffect(() => {
    if (!draft.data || filled.current === pollId) return;
    filled.current = pollId;
    if (!form.getValues("question").trim()) form.setValue("question", draft.data.question, { shouldDirty: true });
    if (!form.getValues("outcome").trim() && draft.data.outcome) form.setValue("outcome", draft.data.outcome, { shouldDirty: true });
    const fields = form.getValues("fields");
    if (draft.data.alternatives && !fields.alternatives?.trim()) form.setValue("fields", { ...fields, alternatives: draft.data.alternatives }, { shouldDirty: true });
    requestAnimationFrame(() => form.setFocus("question"));
  }, [draft.data, form, pollId]);

  const code = draft.error?.data?.code;
  const problem = code === "CONFLICT" ? "This poll was already converted to a decision." : code === "FORBIDDEN" ? "Only the poll's creator or a workspace manager can convert it." : code === "NOT_FOUND" ? "This poll is no longer available." : draft.error ? "The poll could not be loaded." : null;
  return <div className="flex min-w-0 items-start gap-3 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
    <ChartColumnBig size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
    <div className="min-w-0 flex-1 text-sm">
      <p className="text-xs text-text-muted">From a poll · Proposing closes it and links it here</p>
      {problem
        ? <p role="alert" className="mt-1 text-danger">{problem}</p>
        : <p className="mt-1 wrap-anywhere font-medium text-text-primary">{draft.data?.question ?? "Counting the votes…"}</p>}
    </div>
    <button type="button" onClick={source.remove} disabled={disabled} aria-label="Don't link the poll" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"><X size={15} aria-hidden="true" /></button>
  </div>;
}
