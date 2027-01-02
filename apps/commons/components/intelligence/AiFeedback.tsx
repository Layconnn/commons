"use client";

import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useId, useState } from "react";

import type { AiFeature, AiFeedbackReason, AiRating } from "@repo/validators/intelligence";
import { FEATURE_LABELS } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";

// Helpful / Not helpful on one AI output, with the reason menu (H6 FRD, FR-9).
// At most one rating per output and member, changeable; only the rating and
// the reason are stored, never text.

export const FEEDBACK_REASONS: { value: AiFeedbackReason; label: string }[] = [
  { value: "WRONG", label: "Wrong" },
  { value: "MISSING_SOURCE", label: "Missed a source" },
  { value: "NOT_USEFUL", label: "Not useful" },
  { value: "OTHER", label: "Other" },
];

type Choice = { usageId: string; rating: AiRating; reason: AiFeedbackReason | null };

const toggle = "inline-flex min-h-9 items-center gap-1.5 rounded-sm border px-2.5 text-sm pointer-coarse:min-h-11 font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-55";

export function AiFeedback({ usageId, feature }: { usageId: string | null; feature: AiFeature }) {
  const reasonName = useId();
  const [choice, setChoice] = useState<Choice | null>(null);
  const send = trpc.intelligence.feedback.useMutation();
  if (!usageId) return null;
  // A new output starts unrated.
  const current = choice?.usageId === usageId ? choice : null;

  const rate = (rating: AiRating, reason: AiFeedbackReason | null = null) => {
    const previous = current;
    setChoice({ usageId, rating, reason });
    send.mutate({ usageId, rating, ...(reason ? { reason } : {}) }, { onError: () => setChoice(previous) });
  };

  return <div className="min-w-0" role="group" aria-label={`Rate this ${FEATURE_LABELS[feature].toLowerCase()} output`}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-text-secondary">Was this useful?</span>
      {([["HELPFUL", "Helpful", ThumbsUp], ["NOT_HELPFUL", "Not helpful", ThumbsDown]] as const).map(([rating, label, Icon]) => {
        const pressed = current?.rating === rating;
        return <button key={rating} type="button" aria-pressed={pressed} disabled={send.isPending}
          onClick={() => rate(rating, rating === "NOT_HELPFUL" ? current?.reason ?? null : null)}
          className={`${toggle} ${pressed ? "border-transparent bg-brand-action text-on-brand-action" : "border-control-border bg-surface text-text-primary hover:bg-surface-hover"}`}>
          <Icon size={13} aria-hidden="true" />{label}
        </button>;
      })}
    </div>
    {current?.rating === "NOT_HELPFUL" ? <fieldset className="m-0 mt-2 min-w-0 border-0 p-0">
      <legend className="float-left mr-2 py-1.5 text-sm text-text-secondary">What was wrong? (optional)</legend>
      <div className="flex flex-wrap gap-1.5">
        {FEEDBACK_REASONS.map((reason) => <label key={reason.value}
          className={`${toggle} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring ${current.reason === reason.value ? "border-brand-action bg-brand-action text-on-brand-action" : "border-control-border bg-surface text-text-primary hover:bg-surface-hover"}`}>
          <input type="radio" name={reasonName} value={reason.value} checked={current.reason === reason.value} onChange={() => rate("NOT_HELPFUL", reason.value)} className="sr-only" />
          {reason.label}
        </label>)}
      </div>
    </fieldset> : null}
    {send.isError
      ? <p role="alert" className="m-0 mt-2 text-xs text-danger">Could not save your feedback. Try again.</p>
      : current && send.isSuccess ? <p role="status" className="m-0 mt-2 text-xs text-text-muted">Thanks. Your feedback helps improve AI in Commons.</p> : null}
  </div>;
}
