"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";

import {
  CONFIDENCE_LABELS,
  createDecisionInputSchema,
  DECISION_CONFIDENCES,
  DECISION_REVERSIBILITIES,
  REVERSIBILITY_LABELS,
  type DecisionConfidence,
  type DecisionReversibility,
} from "@repo/validators/decision";
import { useDecisionActions } from "@/hooks/useDecision";
import { sentPremises, type premisePayload } from "@/components/premises/writing/usePremiseNotices";
import { blankDecisionDraft, createContent, decisionDraftSchema, DecisionFields, withoutHiddenFields, type DecisionDraft } from "./decisionFields";
import { monthsFromNowInput, REVISIT_QUICK_PICKS, tomorrowInput } from "./decisionDates";
import { decisionError } from "./decisionUI";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { TeamSelect } from "@/components/teams/TeamSelect";
import { Button } from "@/components/ui/Button";
import { PromotionSourceQuote } from "@/components/comment/PromoteToDecision";
import { MessageSourceQuote, useMessagePrefill } from "@/components/conversation/MessagePromotion";
import { PollSourceNote, usePollPrefill } from "@/components/poll/usePollPrefill";
import { PageSourceQuote, usePagePrefill } from "@/components/pages/decisions/usePagePrefill";
import { DraftBanner } from "@/components/intelligence/draft/DraftBanner";
import { useDecisionDraft } from "@/components/intelligence/draft/useDecisionDraft";
import { SimilarDecisionsForForm } from "@/components/intelligence/checks/SimilarDecisions";
import { useDecisionCheck } from "@/components/intelligence/checks/useDecisionCheck";

// A promoted comment or selection (signature depth FRD, F1): the comment's id
// and the quoted text, read from ?fromComment=&quote= on the discussion page.
type Source = { commentId: string; quote: string };

const QUOTE_MAX = 1000;
const QUESTION_MAX = 240;
const commentIdPattern = /^c[a-z0-9]{8,}$/;

// The question a quote suggests: its first non-empty line, cut to fit.
export function questionFromQuote(quote: string): string {
  const line = quote.split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  return line.length > QUESTION_MAX ? `${line.slice(0, QUESTION_MAX - 1).trimEnd()}…` : line;
}

const selectClass = "mt-2 min-h-10 w-full rounded-[10px] border border-control-border bg-surface pl-3 text-sm text-text-primary disabled:opacity-60";

export function CreateDecisionForm({ workspaceId, discussionId, discussionTitle, onCancel, onPrefill, onCreated }: {
  // No discussion when promoting a message (H3 FR-26): the source is the message.
  workspaceId: string; discussionId?: string; discussionTitle: string; onCancel: () => void;
  // Called when the address asks for a promoted comment, so the page can open the form.
  onPrefill?: () => void;
  // Called instead of opening the new decision (a proposal from a page stays on the page, H4 FR-30).
  onCreated?: (decisionId: string) => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { create } = useDecisionActions(workspaceId);
  const form = useForm<DecisionDraft>({ resolver: zodResolver(decisionDraftSchema), defaultValues: blankDecisionDraft, shouldFocusError: true });
  const submission = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  // Public Premises (FR-57, FR-60): the reasons and the answers to notices.
  const premises = useRef<(() => ReturnType<typeof premisePayload>) | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const uploader = useUploader(workspaceId);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [confidence, setConfidence] = useState<DecisionConfidence | "">("");
  const [reversibility, setReversibility] = useState<DecisionReversibility | "">("");
  const [revisitAt, setRevisitAt] = useState("");
  // The owning team (H7 FR-12).
  const [teamId, setTeamId] = useState<string | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const busy = create.isPending || form.formState.isSubmitting || Boolean(createdId);
  // A whole reply promoted without a selection suggests its first line, unless the member typed one.
  const prefillQuestion = useCallback((question: string) => {
    if (!form.getValues("question").trim()) form.setValue("question", question, { shouldDirty: true });
  }, [form]);

  // Prefill once per promoted comment and quote (FR-1, FR-2).
  const fromComment = params?.get("fromComment") ?? null;
  const quote = (params?.get("quote") ?? "").trim().slice(0, QUOTE_MAX);
  const prefilled = useRef<string | null>(null);
  useEffect(() => {
    if (!fromComment || !commentIdPattern.test(fromComment)) return;
    const key = `${fromComment}\n${quote}`;
    if (prefilled.current === key) return;
    prefilled.current = key;
    setSource({ commentId: fromComment, quote });
    if (quote) form.setValue("question", questionFromQuote(quote), { shouldDirty: true });
    onPrefill?.();
    requestAnimationFrame(() => form.setFocus("question"));
  }, [fromComment, quote, form, onPrefill]);

  // H3 slots (prefill): real-time rows replace their own placeholder with one line.
  const messageSource = useMessagePrefill(params);
  const pollSource = usePollPrefill(workspaceId, params, form, onPrefill);
  // /H3 slots
  // H4 slots (prefill): knowledge rows replace their own placeholder with one line.
  const pageSource = usePagePrefill(workspaceId, params, form, onPrefill);
  // /H4 slots
  // H6 slots (prefill): intelligence rows replace their own placeholder with one line.
  const aiDraft = useDecisionDraft(params, form, onPrefill, workspaceId);
  const check = useDecisionCheck({ workspaceId, mode: "propose" });
  // /H6 slots

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (inFlight.current || createdId) { event.preventDefault(); return; }
    const blocker = uploadBlocker(uploader);
    setBlocked(blocker);
    if (blocker) { event.preventDefault(); return; }
    inFlight.current = true;
    void form.handleSubmit(async (draft) => {
      const content = {
        workspaceId, ...(pollSource ? { sourcePollId: pollSource.pollId } : pageSource?.input ?? messageSource.input ?? { sourceDiscussionId: discussionId }), ...createContent(draft),
        ...(confidence ? { confidence } : {}),
        ...(reversibility ? { reversibility } : {}),
        ...(revisitAt ? { revisitAt } : {}),
        ...(teamId ? { teamId } : {}),
        ...(source && !pollSource ? { sourceCommentId: source.commentId, ...(source.quote ? { sourceQuote: source.quote } : {}) } : {}),
        attachmentIds: uploader.attachmentIds,
        ...sentPremises(premises.current?.()),
      };
      // H6 slots (submit): intelligence rows replace their own placeholder with one line.
      if (aiDraft) Object.assign(content, { aiDraftToken: aiDraft.token });
      // H6 row 6: the create below runs through check.run(...), which passes the check dialog's choice as input.check.
      // /H6 slots
      const fingerprint = JSON.stringify(content);
      if (submission.current?.fingerprint !== fingerprint) submission.current = { fingerprint, key: crypto.randomUUID() };
      const idempotencyKey = submission.current.key;
      try {
        await check.run({ question: content.question, outcome: content.outcome ?? undefined, rationale: draft.fields.rationale, type: content.type }, async (decisionCheck) => {
          const parsed = createDecisionInputSchema.safeParse({ ...content, idempotencyKey, ...(decisionCheck ? { check: decisionCheck } : {}) });
          if (!parsed.success) return;
          const decision = await create.mutateAsync(parsed.data);
          setCreatedId(decision.id);
          if (onCreated) onCreated(decision.id);
          else router.push(`/workspace/${workspaceId}/decisions/${decision.id}`);
        });
      } catch {
        // The draft and key remain intact so retrying the same payload is safe.
      } finally { inFlight.current = false; }
    }, () => { inFlight.current = false; })(event);
  };

  const cancel = () => {
    // Text in fields the chosen type lacks is kept only until the form closes (FR-15).
    form.reset(withoutHiddenFields(form.getValues()), { keepDefaultValues: true });
    setSource(null);
    pollSource?.remove();
    onCancel();
  };

  return <form onSubmit={onSubmit} noValidate className="space-y-5">
    <p className="max-w-[72ch] text-sm leading-6 text-text-secondary">Linked to <strong className="wrap-anywhere text-text-primary">{discussionTitle}</strong>. Add an outcome and the type&apos;s fields now or before a workspace manager finalizes it.</p>
    {/* The source with its author and time, quoted from the reply when no text was selected (signature depth F1, step 2). */}
    {pollSource ? <PollSourceNote source={pollSource} disabled={busy} /> : null}
    {pageSource && !pollSource ? <PageSourceQuote source={pageSource} pageTitle={discussionTitle} /> : null}
    {source && !pollSource ? <PromotionSourceQuote source={{ commentId: source.commentId, quote: source.quote || null }} onQuestion={prefillQuestion} onRemove={() => setSource(null)} disabled={busy} /> : null}
    {pollSource || pageSource ? null : <MessageSourceQuote workspaceId={workspaceId} prefill={messageSource} onQuestion={prefillQuestion} disabled={busy} />}
    {/* H6 slots (draft banner): intelligence rows replace their own placeholder with one line. */}
    <DraftBanner draftToken={aiDraft?.token ?? null} />
    {/* /H6 slots */}
    <AttachmentComposer uploader={uploader} disabled={busy}>
      <DecisionFields prefix="propose-decision" form={form} disabled={busy} premisesRef={premises} />
    </AttachmentComposer>
    {/* H6 slots (below the question): intelligence rows replace their own placeholder with one line. */}
    <SimilarDecisionsForForm workspaceId={workspaceId} control={form.control} />{check.dialog}
    {/* /H6 slots */}
    <fieldset disabled={busy} className="min-w-0 border-t border-border-subtle pt-5">
      <legend className="sr-only">Confidence, reversibility and revisit date</legend>
      <p className="text-sm font-medium text-text-primary">How sure, how reversible, and when to look again</p>
      <p className="mt-1 text-xs leading-5 text-text-muted">Optional. You become the owner; stewards can change these later.</p>
      <div className="mt-3 grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="min-w-0">
          <label htmlFor="propose-decision-confidence" className="block text-sm font-medium text-text-primary">Confidence</label>
          <select id="propose-decision-confidence" value={confidence} onChange={(event) => setConfidence(event.target.value as DecisionConfidence | "")} className={selectClass}>
            <option value="">Not set</option>
            {DECISION_CONFIDENCES.map((value) => <option key={value} value={value}>{CONFIDENCE_LABELS[value]}</option>)}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="propose-decision-reversibility" className="block text-sm font-medium text-text-primary">Reversibility</label>
          <select id="propose-decision-reversibility" value={reversibility} onChange={(event) => setReversibility(event.target.value as DecisionReversibility | "")} className={selectClass}>
            <option value="">Not set</option>
            {DECISION_REVERSIBILITIES.map((value) => <option key={value} value={value}>{REVERSIBILITY_LABELS[value]}</option>)}
          </select>
        </div>
        <div className="min-w-0 sm:col-span-2 xl:col-span-1">
          <label htmlFor="propose-decision-revisit" className="block text-sm font-medium text-text-primary">Revisit on</label>
          <input id="propose-decision-revisit" type="date" min={tomorrowInput()} value={revisitAt} onChange={(event) => setRevisitAt(event.target.value)} aria-describedby="propose-decision-revisit-picks" className={`${selectClass} pr-3`} />
          <div id="propose-decision-revisit-picks" role="group" aria-label="Revisit in" className="mt-2 flex flex-wrap gap-1.5">
            {REVISIT_QUICK_PICKS.map((months) => <button key={months} type="button" onClick={() => setRevisitAt(monthsFromNowInput(months))} className="min-h-8 rounded-full border border-border-subtle px-2.5 text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">{months === 12 ? "1 year" : `${months} ${months === 1 ? "month" : "months"}`}</button>)}
            {revisitAt ? <button type="button" onClick={() => setRevisitAt("")} className="min-h-8 rounded-full px-2.5 text-xs text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Clear</button> : null}
          </div>
        </div>
      </div>
    </fieldset>
    {/* H7 slots (decision form): enterprise rows fill their own component's body. */}
    <TeamSelect workspaceId={workspaceId} value={teamId} onChange={setTeamId} disabled={busy} />
    {/* /H7 slots */}
    {blocked && uploadBlocker(uploader) ? <p role="alert" className="text-sm text-danger">{uploadBlocker(uploader)}</p> : null}
    {create.error ? <div role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-4 py-3 text-sm text-danger">{decisionError(create.error, create.error.data?.code === "BAD_REQUEST" && create.error.message ? `${create.error.message} Your draft is still here.` : "Could not save the proposal. Your draft is still here; please try again.")}{["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(create.error.data?.code ?? "") ? <Link href={`/workspace/${workspaceId}/decisions`} className="mt-2 block font-semibold underline">Open decisions</Link> : null}</div> : null}
    {createdId ? <p role="status" className="text-sm text-text-secondary">Proposal saved. <Link href={`/workspace/${workspaceId}/decisions/${createdId}`} className="font-semibold text-brand-link underline">Open decision</Link></p> : null}
    <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
      <Button type="submit" variant="primary" disabled={busy || check.checking}>{createdId ? "Proposal saved" : check.status ?? (busy ? "Saving proposal..." : "Save proposal")}</Button>
    </div>
  </form>;
}
