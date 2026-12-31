"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { PAGE_COMMENT_MAX } from "@repo/validators/page-comment";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { Button } from "@/components/ui/Button";

// The field every page comment is written in: a new thread's first comment,
// a reply, or an edit (knowledge FRD, F9, FR-34, FR-35). Markdown and
// @mentions; Ctrl or Cmd+Enter sends, Escape cancels. A refused send keeps
// the text and shows why.

const schema = z.object({
  body: z.string().trim().min(1, "Write a comment.").max(PAGE_COMMENT_MAX, `Keep comments under ${PAGE_COMMENT_MAX.toLocaleString("en")} characters.`),
});
type Values = z.infer<typeof schema>;

export type CommentComposerProps = {
  workspaceId: string;
  // The field's accessible name ("Comment", "Reply", "Edit comment").
  label: string;
  submitLabel: string;
  placeholder?: string;
  initial?: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<unknown>;
  onCancel?: () => void;
  // A reply field starts as one line and grows on focus.
  compact?: boolean;
};

const fieldClass = "w-full resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted hover:border-text-muted focus-visible:border-brand-link focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60";

export function CommentComposer({ workspaceId, label, submitLabel, placeholder, initial = "", autoFocus = false, onSubmit, onCancel, compact = false }: CommentComposerProps) {
  const id = useId();
  const fieldId = `comment-${id}`;
  const errorId = `${fieldId}-error`;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { body: initial } });
  const [refused, setRefused] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(!compact || Boolean(initial));
  const body = useWatch({ control: form.control, name: "body" }) ?? "";
  const busy = form.formState.isSubmitting;
  const { setFocus } = form;

  useEffect(() => {
    if (autoFocus) setFocus("body");
  }, [autoFocus, setFocus]);

  const submit = form.handleSubmit(async (values) => {
    setRefused(null);
    try {
      await onSubmit(values.body.trim());
      form.reset({ body: "" });
      if (compact) setExpanded(false);
    } catch (error) {
      setRefused(error instanceof Error && error.message ? error.message : "Could not send this comment. Try again.");
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && onCancel) {
      // The side panel would close on Escape; a field with text cancels first.
      event.stopPropagation();
      event.preventDefault();
      onCancel();
    }
  };

  const problem = form.formState.errors.body?.message ?? refused;
  return <form onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown} onFocus={() => setExpanded(true)} noValidate className="min-w-0">
    <label htmlFor={fieldId} className="sr-only">{label}</label>
    <MentionTextarea
      workspaceId={workspaceId}
      registration={form.register("body", { onBlur: () => { if (compact && !form.getValues("body").trim()) setExpanded(false); } })}
      value={body}
      onInsert={(value) => form.setValue("body", value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
      id={fieldId}
      rows={expanded ? 3 : 1}
      maxLength={PAGE_COMMENT_MAX}
      placeholder={placeholder ?? "Write a comment. @ to mention."}
      aria-invalid={Boolean(problem)}
      aria-describedby={problem ? errorId : undefined}
      disabled={busy}
      className={`${fieldClass} ${expanded ? "min-h-20" : "min-h-10"}`}
    />
    {problem ? <p id={errorId} role="alert" className="mt-1.5 text-xs text-danger">{problem}</p> : null}
    {expanded || body.trim() ? <div className="mt-2 flex items-center justify-end gap-2">
      {onCancel ? <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button> : null}
      <Button size="sm" variant="primary" type="submit" disabled={busy} icon={busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : undefined}>{submitLabel}</Button>
    </div> : null}
  </form>;
}
