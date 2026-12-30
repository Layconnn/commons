"use client";

import { LoaderCircle, Plus, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";

import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POLL_QUESTION_MAX } from "@repo/validators/poll";
import { Button } from "@/components/ui/Button";
import { useCreatePoll } from "@/hooks/usePoll";
import { closesAtFor, POLL_CLOSING_PRESETS, toLocalInput, type PollClosingPreset } from "@/lib/poll/results";
import { PollModal, pollFieldClasses } from "./PollModal";

// The poll dialog (real time FRD, F10 step 1; FR-35): a question, 2 to 10
// options, single or multiple choice, anonymous or not, and an optional
// closing time. It posts as a message in a conversation, or as a reply in a
// discussion (FR-40).

export type PollPlace = { conversationId: string } | { discussionId: string; parentCommentId?: string | null };

export type PollDraft = {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  closing: PollClosingPreset;
  custom: string;
};

export type PollProblems = Partial<Record<"question" | "options" | "closing", string>> & { option?: Record<number, string> };

const MIN_AHEAD_MS = 5 * 60 * 1000;
const MAX_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;

// What stops a draft from posting, in the dialog's words (FR-35).
export function pollDraftProblems(draft: PollDraft, now = new Date()): PollProblems {
  const problems: PollProblems = {};
  const question = draft.question.trim();
  if (!question) problems.question = "Write the question.";
  else if (question.length > POLL_QUESTION_MAX) problems.question = `Keep the question under ${POLL_QUESTION_MAX} characters.`;
  const filled = draft.options.map((option) => option.trim());
  const option: Record<number, string> = {};
  filled.forEach((value, index) => {
    if (value.length > POLL_OPTION_MAX) option[index] = `Keep options under ${POLL_OPTION_MAX} characters.`;
    else if (value && filled.slice(0, index).some((earlier) => earlier.toLowerCase() === value.toLowerCase())) option[index] = "Each option must be different.";
  });
  if (Object.keys(option).length) problems.option = option;
  if (filled.filter(Boolean).length < POLL_OPTIONS_MIN) problems.options = "Add at least two options.";
  if (draft.closing === "custom") {
    const at = closesAtFor("custom", draft.custom, now);
    if (!at) problems.closing = "Pick a closing date and time.";
    else if (at.getTime() - now.getTime() < MIN_AHEAD_MS) problems.closing = "Choose a closing time at least 5 minutes from now.";
    else if (at.getTime() - now.getTime() > MAX_AHEAD_MS) problems.closing = "Choose a closing time within 30 days.";
  }
  return problems;
}

const hasProblems = (problems: PollProblems) => Boolean(problems.question || problems.options || problems.closing || problems.option);

export function PollDialog({ workspaceId, place, initial, onClose, onPosted, returnFocus }: {
  workspaceId: string;
  place: PollPlace;
  initial?: { question: string; options: string[] };
  onClose: () => void;
  onPosted?: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const create = useCreatePoll(workspaceId);
  const [draft, setDraft] = useState<PollDraft>(() => {
    const options = (initial?.options ?? []).slice(0, POLL_OPTIONS_MAX);
    return { question: initial?.question ?? "", options: options.length >= 2 ? options : [...options, "", ""].slice(0, Math.max(2, options.length)), multiple: false, anonymous: false, closing: "none", custom: "" };
  });
  const [submitted, setSubmitted] = useState(false);
  const optionRefs = useRef<Array<HTMLInputElement | null>>([]);
  // One nonce per content: a retry of the same poll never posts it twice.
  const nonce = useRef<{ fingerprint: string; value: string } | null>(null);
  const problems = submitted ? pollDraftProblems(draft) : {};
  const busy = create.isPending;
  const inDiscussion = "discussionId" in place;

  const update = (patch: Partial<PollDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const setOption = (index: number, value: string) => update({ options: draft.options.map((option, at) => (at === index ? value : option)) });
  const addOption = () => {
    if (draft.options.length >= POLL_OPTIONS_MAX) return;
    update({ options: [...draft.options, ""] });
    requestAnimationFrame(() => optionRefs.current[draft.options.length]?.focus());
  };
  const removeOption = (index: number) => {
    update({ options: draft.options.filter((_, at) => at !== index) });
    requestAnimationFrame(() => optionRefs.current[Math.max(0, index - 1)]?.focus());
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React events cross portals: keep this submit from reaching the reply form.
    event.stopPropagation();
    if (busy) return;
    setSubmitted(true);
    const found = pollDraftProblems(draft);
    if (hasProblems(found)) {
      requestAnimationFrame(() => {
        const target = found.question ? document.getElementById(`${id}-question`) : found.options || found.option ? optionRefs.current[draft.options.findIndex((option, index) => !option.trim() || found.option?.[index])] : document.getElementById(`${id}-custom`);
        target?.focus();
      });
      return;
    }
    const closesAt = closesAtFor(draft.closing, draft.custom);
    const content = {
      workspaceId,
      ...("conversationId" in place ? { conversationId: place.conversationId } : { discussionId: place.discussionId, ...(place.parentCommentId ? { parentCommentId: place.parentCommentId } : {}) }),
      question: draft.question.trim(),
      options: draft.options.map((option) => option.trim()).filter(Boolean),
      multiple: draft.multiple,
      anonymous: draft.anonymous,
      ...(closesAt ? { closesAt } : {}),
    };
    const fingerprint = JSON.stringify({ ...content, closesAt: draft.closing === "custom" ? draft.custom : draft.closing });
    if (nonce.current?.fingerprint !== fingerprint) nonce.current = { fingerprint, value: crypto.randomUUID() };
    try {
      await create.mutateAsync({ ...content, clientNonce: nonce.current.value });
      nonce.current = null;
      onPosted?.();
      onClose();
    } catch {
      // The draft stays for another try.
    }
  };

  const serverError = create.error
    ? create.error.data?.code === "BAD_REQUEST" && create.error.message && !create.error.message.startsWith("[")
      ? create.error.message
      : create.error.data?.code === "FORBIDDEN" || create.error.data?.code === "NOT_FOUND"
        ? create.error.message || "You can't post a poll here."
        : create.error.data?.code === "TOO_MANY_REQUESTS" ? "Too many polls at once. Wait a minute and try again." : "The poll could not be posted. Please try again."
    : null;
  const now = new Date();

  return <PollModal titleId={titleId} label="Poll" title="Create a poll" busy={busy} onClose={onClose} returnFocus={returnFocus}
    description={inDiscussion ? "It posts as a reply. Everyone in the discussion can vote and see results as they come in." : "It posts as a message. Everyone in the conversation can vote and see results as they come in."}
    footer={<>
      <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button type="submit" form={`${id}-form`} variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}>{busy ? "Posting poll..." : "Post poll"}</Button>
    </>}>
    <form id={`${id}-form`} onSubmit={submit} noValidate className="mt-5 space-y-5">
      <div>
        <label htmlFor={`${id}-question`} className="block text-sm font-medium text-text-primary">Question</label>
        <textarea id={`${id}-question`} data-autofocus value={draft.question} onChange={(event) => update({ question: event.target.value })} rows={2} maxLength={POLL_QUESTION_MAX} disabled={busy}
          placeholder="What should we ask the team?" aria-invalid={Boolean(problems.question)} aria-describedby={`${id}-question-help${problems.question ? ` ${id}-question-error` : ""}`}
          className={`${pollFieldClasses} mt-2 resize-y leading-6`} />
        <p id={`${id}-question-help`} className="mt-1 text-xs text-text-muted">{draft.question.length}/{POLL_QUESTION_MAX}</p>
        {problems.question ? <p id={`${id}-question-error`} role="alert" className="mt-1 text-sm text-danger">{problems.question}</p> : null}
      </div>

      <fieldset className="min-w-0" aria-describedby={problems.options ? `${id}-options-error` : undefined}>
        <legend className="text-sm font-medium text-text-primary">Options</legend>
        <p className="mt-1 text-xs text-text-muted">2 to {POLL_OPTIONS_MAX} options, each up to {POLL_OPTION_MAX} characters.</p>
        <ol className="mt-2 space-y-2">
          {draft.options.map((option, index) => {
            const error = problems.option?.[index];
            return <li key={index} className="flex min-w-0 items-start gap-2">
              <span aria-hidden="true" className="mt-2.5 w-5 shrink-0 text-right font-mono text-xs text-text-muted">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <input ref={(element) => { optionRefs.current[index] = element; }} type="text" value={option} onChange={(event) => setOption(index, event.target.value)} maxLength={POLL_OPTION_MAX} disabled={busy}
                  aria-label={`Option ${index + 1}`} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-option-${index}-error` : undefined}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (index === draft.options.length - 1) addOption(); else optionRefs.current[index + 1]?.focus(); } }}
                  className={`${pollFieldClasses} min-h-10`} />
                {error ? <p id={`${id}-option-${index}-error`} role="alert" className="mt-1 text-sm text-danger">{error}</p> : null}
              </div>
              {draft.options.length > POLL_OPTIONS_MIN
                ? <button type="button" onClick={() => removeOption(index)} disabled={busy} aria-label={`Remove option ${index + 1}`} className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"><X size={16} aria-hidden="true" /></button>
                : <span aria-hidden="true" className="size-10 shrink-0" />}
            </li>;
          })}
        </ol>
        {problems.options ? <p id={`${id}-options-error`} role="alert" className="mt-2 text-sm text-danger">{problems.options}</p> : null}
        {draft.options.length < POLL_OPTIONS_MAX
          ? <Button size="sm" variant="ghost" onClick={addOption} disabled={busy} className="ml-7 mt-2" icon={<Plus size={14} aria-hidden="true" />}>Add an option</Button>
          : <p className="ml-7 mt-2 text-xs text-text-muted">Up to ten options.</p>}
      </fieldset>

      <fieldset className="min-w-0 border-t border-border-subtle pt-4">
        <legend className="sr-only">Voting</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-10 cursor-pointer items-start gap-2.5 text-sm text-text-primary">
            <input type="checkbox" checked={draft.multiple} onChange={(event) => update({ multiple: event.target.checked })} disabled={busy} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
            <span><span className="font-medium">Allow more than one choice</span><span className="block text-xs text-text-muted">Otherwise each person picks one.</span></span>
          </label>
          <label className="flex min-h-10 cursor-pointer items-start gap-2.5 text-sm text-text-primary">
            <input type="checkbox" checked={draft.anonymous} onChange={(event) => update({ anonymous: event.target.checked })} disabled={busy} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
            <span><span className="font-medium">Anonymous votes</span><span className="block text-xs text-text-muted">Nobody, you and managers included, sees who voted for what.</span></span>
          </label>
        </div>
      </fieldset>

      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor={`${id}-closing`} className="block text-sm font-medium text-text-primary">Closes</label>
          <select id={`${id}-closing`} value={draft.closing} disabled={busy} onChange={(event) => {
            const closing = event.target.value as PollClosingPreset;
            update({ closing, ...(closing === "custom" && !draft.custom ? { custom: toLocalInput(new Date(Date.now() + 24 * 60 * 60 * 1000)) } : {}) });
          }} className={`${pollFieldClasses} mt-2 min-h-10`}>
            {POLL_CLOSING_PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
          </select>
        </div>
        {draft.closing === "custom" ? <div className="min-w-0">
          <label htmlFor={`${id}-custom`} className="block text-sm font-medium text-text-primary">Closing date and time</label>
          <input id={`${id}-custom`} type="datetime-local" value={draft.custom} disabled={busy} onChange={(event) => update({ custom: event.target.value })}
            min={toLocalInput(new Date(now.getTime() + MIN_AHEAD_MS))} max={toLocalInput(new Date(now.getTime() + MAX_AHEAD_MS))}
            aria-invalid={Boolean(problems.closing)} aria-describedby={problems.closing ? `${id}-closing-error` : undefined} className={`${pollFieldClasses} mt-2 min-h-10`} />
        </div> : null}
      </div>
      {problems.closing ? <p id={`${id}-closing-error`} role="alert" className="text-sm text-danger">{problems.closing}</p> : null}
      {serverError ? <p role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{serverError} Your poll is still here.</p> : null}
      {busy ? <span role="status" className="sr-only">Posting poll...</span> : null}
    </form>
  </PollModal>;
}
