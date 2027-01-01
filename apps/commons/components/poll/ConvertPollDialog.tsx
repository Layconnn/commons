"use client";

import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";

import { FieldNotices, PremiseAnnouncer } from "@/components/premises/writing/FieldNotices";
import { premisePayload, sentPremises, usePremiseNotices } from "@/components/premises/writing/usePremiseNotices";
import { Button } from "@/components/ui/Button";
import { usePollConvertDraft } from "@/hooks/usePoll";
import { usePremiseList } from "@/hooks/usePremiseList";
import { DECISION_QUESTION_MAX } from "@/lib/poll/results";
import { trpc } from "@/lib/trpc/api-client";
import { PollModal, pollFieldClasses } from "./PollModal";

// Convert a poll in a conversation to a decision proposal (FRD F10 step 4,
// FR-39): the decision form's fields a poll fills (question, proposed
// outcome, alternatives with their votes), editable before proposing. A
// conversation has no discussion to host the full H2 form, so the proposal
// is made here; every other field can be added on the record afterwards.
// Discussion polls open the discussion's own form (?fromPoll=).
function proposeError(error: { data?: { code?: string } | null; message?: string }): string {
  const code = error.data?.code;
  if ((code === "CONFLICT" || code === "FORBIDDEN" || code === "NOT_FOUND") && error.message) return error.message;
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  return "The proposal could not be saved. Your text is still here; please try again.";
}

export function ConvertPollDialog({ workspaceId, pollId, privateSource, onClose, returnFocus }: {
  workspaceId: string;
  pollId: string;
  // Private channels, direct and group messages: the decision is visible to
  // the whole workspace (FRD, Errors and notices).
  privateSource: boolean;
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const router = useRouter();
  const utils = trpc.useUtils();
  const draft = usePollConvertDraft(workspaceId, pollId);
  const create = trpc.decision.create.useMutation({
    onSuccess: () => {
      void utils.poll.get.invalidate({ workspaceId, pollId });
      void utils.decision.listByWorkspace.invalidate({ workspaceId });
    },
  });
  const [question, setQuestion] = useState("");
  const [outcome, setOutcome] = useState("");
  const [alternatives, setAlternatives] = useState("");
  const [missing, setMissing] = useState(false);
  const filled = useRef(false);
  const key = useRef<{ fingerprint: string; value: string } | null>(null);
  const busy = create.isPending || create.isSuccess;
  // Public Premises (FR-58): the alternatives are not read, they were not chosen.
  const premises = usePremiseNotices({
    fields: [{ id: `${id}-question`, field: "question", text: question }, { id: `${id}-outcome`, field: "outcome", text: outcome }],
    ...usePremiseList(),
  });

  useEffect(() => {
    if (!draft.data || filled.current) return;
    filled.current = true;
    setQuestion(draft.data.question);
    setOutcome(draft.data.outcome);
    setAlternatives(draft.data.alternatives);
  }, [draft.data]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    if (!question.trim()) { setMissing(true); document.getElementById(`${id}-question`)?.focus(); return; }
    const content = { workspaceId, sourcePollId: pollId, question: question.trim(), ...(outcome.trim() ? { outcome: outcome.trim() } : {}), ...(alternatives.trim() ? { alternatives: alternatives.trim() } : {}), ...sentPremises(premisePayload([], id, premises.answers)) };
    const fingerprint = JSON.stringify(content);
    if (key.current?.fingerprint !== fingerprint) key.current = { fingerprint, value: crypto.randomUUID() };
    try {
      const decision = await create.mutateAsync({ ...content, idempotencyKey: key.current.value });
      onClose();
      router.push(`/workspace/${workspaceId}/decisions/${decision.id}`);
    } catch {
      // The fields stay for another try.
    }
  };

  const loadError = draft.error
    ? draft.error.data?.code === "CONFLICT" ? "This poll was already converted to a decision." : draft.error.data?.code === "FORBIDDEN" ? "Only the poll's creator or a workspace manager can convert it." : "The poll could not be loaded. Please try again."
    : null;

  return <PollModal titleId={`${id}-title`} label="Poll" title="Convert to a decision" busy={busy} onClose={onClose} returnFocus={returnFocus}
    description={<>Proposing closes the poll and links it to the decision. You can add the rest of the record afterwards.</>}
    footer={<>
      <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button type="submit" form={`${id}-form`} variant="primary" disabled={busy || !draft.data} icon={busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}>{busy ? "Proposing..." : "Propose"}</Button>
    </>}>
    {privateSource ? <p className="mt-4 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">This decision and the poll&apos;s question will be visible to everyone in the workspace.</p> : null}
    {draft.isLoading ? <p role="status" className="mt-5 text-sm text-text-muted">Counting the votes…</p> : null}
    {loadError ? <p role="alert" className="mt-5 text-sm text-danger">{loadError}</p> : null}
    {draft.data ? <form id={`${id}-form`} onSubmit={submit} noValidate className="mt-5 space-y-4">
      <div>
        <label htmlFor={`${id}-question`} className="block text-sm font-medium text-text-primary">Question</label>
        <input id={`${id}-question`} data-autofocus type="text" value={question} maxLength={DECISION_QUESTION_MAX} disabled={busy} onChange={(event) => { setQuestion(event.target.value); setMissing(false); }}
          aria-invalid={missing} aria-describedby={missing ? `${id}-question-error` : undefined} className={`${pollFieldClasses} mt-2 min-h-10`} />
        {missing ? <p id={`${id}-question-error`} role="alert" className="mt-1 text-sm text-danger">Write the decision&apos;s question.</p> : null}
        <FieldNotices premises={premises} fieldId={`${id}-question`} />
      </div>
      <div>
        <label htmlFor={`${id}-outcome`} className="block text-sm font-medium text-text-primary">Proposed outcome</label>
        <p id={`${id}-outcome-help`} className="mt-1 text-xs text-text-muted">The leading option, or the tie. Change it if the team settled elsewhere.</p>
        <textarea id={`${id}-outcome`} value={outcome} rows={2} maxLength={5000} disabled={busy} onChange={(event) => setOutcome(event.target.value)} aria-describedby={`${id}-outcome-help`} className={`${pollFieldClasses} mt-2 resize-y leading-6`} />
        <FieldNotices premises={premises} fieldId={`${id}-outcome`} />
      </div>
      <div>
        <label htmlFor={`${id}-alternatives`} className="block text-sm font-medium text-text-primary">Alternatives considered</label>
        <textarea id={`${id}-alternatives`} value={alternatives} rows={4} maxLength={5000} disabled={busy} onChange={(event) => setAlternatives(event.target.value)} className={`${pollFieldClasses} mt-2 resize-y font-mono text-[0.8125rem] leading-6`} />
      </div>
      {create.error ? <p role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{proposeError(create.error)}</p> : null}
      <PremiseAnnouncer premises={premises} />
    </form> : null}
  </PollModal>;
}
