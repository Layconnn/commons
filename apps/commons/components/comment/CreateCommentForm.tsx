"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";

import { createCommentInputSchema, type CreateCommentInput } from "@repo/validators/comment";
import { commentActionError } from "@/components/comment/commentErrors";
import { useCommentActions } from "@/hooks/useComment";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { MarkdownField } from "@/components/common/MarkdownField";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { SendLaterButton } from "@/components/scheduling/SendLaterButton";
import { SlashMenu } from "@/components/slash/SlashMenu";
import { Button } from "@/components/ui/Button";
import { PollButton } from "@/components/poll/PollButton";
import { whenShown } from "@/lib/live/useLiveThread";
import { clearDraft, draftKey, readDraft, writeDraft } from "@/lib/live/drafts";

// The reply box, at the end of the thread and under a reply (arch redesign FRD,
// FR-28): one frame around the words, the files and the buttons.
export function CreateCommentForm({ discussionId, workspaceId, parentCommentId, active = true, onCancel, onCreated }: {
  discussionId: string;
  workspaceId: string;
  parentCommentId?: string;
  active?: boolean;
  onCancel?: () => void;
  // Told which reply was made; the caller then decides where the focus goes.
  onCreated?: (commentId: string | undefined) => void;
}) {
  const form = useForm<CreateCommentInput>({
    resolver: zodResolver(createCommentInputSchema),
    defaultValues: { discussionId, parentCommentId, body: "", attachmentIds: [] },
    shouldFocusError: true,
  });
  const { create } = useCommentActions(discussionId, workspaceId);

  // The unsent draft survives a reload, or a live update that deletes the
  // discussion or removes access (live updates FR-16).
  const storageKey = draftKey(discussionId, parentCommentId);
  const body = form.watch("body");
  useEffect(() => {
    const saved = readDraft(storageKey);
    if (saved && !form.getValues("body")) form.setValue("body", saved, { shouldDirty: true });
  }, [form, storageKey]);
  useEffect(() => { writeDraft(storageKey, body); }, [storageKey, body]);
  const submittingRef = useRef(false);
  // One key per draft: a retry of the same content replays instead of duplicating.
  const submissionRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const [posted, setPosted] = useState(false);
  const uploader = useUploader(workspaceId);
  const [blocked, setBlocked] = useState<string | null>(null);
  const busy = form.formState.isSubmitting || create.isPending;
  // The schema accepts a reply that is only files, so it sees them too.
  const attachmentKey = uploader.attachmentIds.join(",");
  useEffect(() => {
    form.setValue("attachmentIds", attachmentKey ? attachmentKey.split(",") : [], { shouldValidate: form.formState.isSubmitted });
  }, [attachmentKey, form]);
  const fieldId = `comment-body-${parentCommentId ?? "root"}`;
  const fieldErrorId = `${fieldId}-error`;
  const { setFocus } = form;
  // The field is disabled while a reply is posted, which drops the focus; give it
  // back, with the new reply in sight above the box.
  const formRef = useRef<HTMLFormElement>(null);
  const settledRef = useRef<{ commentId?: string } | null>(null);
  useEffect(() => {
    const settled = settledRef.current;
    if (busy || !settled) return;
    settledRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !formRef.current?.contains(active)) return;
    document.getElementById(fieldId)?.focus({ preventScroll: true });
    if (settled.commentId) whenShown(settled.commentId, (posted) => {
      if (!posted || !formRef.current?.contains(document.activeElement)) return;
      formRef.current.scrollIntoView?.({ block: "nearest" });
      posted.scrollIntoView?.({ block: "nearest" });
    });
  }, [busy, fieldId]);

  useEffect(() => {
    if (active && parentCommentId) setFocus("body");
  }, [active, parentCommentId, setFocus]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (submittingRef.current) {
      event.preventDefault();
      return;
    }
    const blocker = uploadBlocker(uploader);
    setBlocked(blocker);
    if (blocker) {
      event.preventDefault();
      return;
    }
    submittingRef.current = true;
    void form.handleSubmit(async (values) => {
      setPosted(false);
      try {
        const fingerprint = JSON.stringify([values.body, values.attachmentIds]);
        if (submissionRef.current?.fingerprint !== fingerprint) {
          submissionRef.current = { fingerprint, key: crypto.randomUUID() };
        }
        const created = await create.mutateAsync({ ...values, idempotencyKey: submissionRef.current.key });
        submissionRef.current = null;
        clearDraft(storageKey);
        form.reset({ discussionId, parentCommentId, body: "", attachmentIds: [] });
        uploader.reset();
        setPosted(true);
        if (onCreated) onCreated(created?.id);
        else settledRef.current = { commentId: created?.id };
      } catch {
        // Keep the draft for another attempt.
        settledRef.current = {};
      } finally {
        submittingRef.current = false;
      }
    }, () => { submittingRef.current = false; })(event);
  };

  const serverError = commentActionError(create.error, "Your comment could not be posted. Please try again.");
  return (
    <form ref={formRef} onSubmit={onSubmit} data-live-hold="" className="min-w-0" noValidate>
      <div className="canopy-field-frame min-w-0 rounded-sm border border-control-border bg-surface">
        <AttachmentComposer uploader={uploader} disabled={busy} actions={<>
          <span className="text-xs tabular-nums text-text-muted"><span className="sr-only">Characters: </span>{body.length}/5000</span>
          {busy ? <span role="status" className="sr-only">{parentCommentId ? "Posting reply..." : "Posting comment..."}</span> : null}
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            {/* H3 slots (reply form): real-time rows replace their own placeholder with one line. */}
            <PollButton workspaceId={workspaceId} discussionId={discussionId} parentCommentId={parentCommentId ?? null} disabled={busy} />
            <SendLaterButton workspaceId={workspaceId} target={{ discussionId, parentCommentId: parentCommentId ?? null }} body={body} disabled={busy} onScheduled={() => { clearDraft(storageKey); form.reset({ discussionId, parentCommentId, body: "", attachmentIds: [] }); }} />
            <SlashMenu workspaceId={workspaceId} place="discussion" discussionId={discussionId} parentCommentId={parentCommentId ?? null} text={body} onReplace={(text) => form.setValue("body", text, { shouldDirty: true })} onRan={() => { clearDraft(storageKey); form.reset({ discussionId, parentCommentId, body: "", attachmentIds: [] }); }} />
            {/* /H3 slots */}
            {onCancel ? <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button> : null}
            <Button type="submit" variant="primary" disabled={busy} className="min-h-11" icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : undefined}>
              {busy ? "Posting..." : parentCommentId ? "Post reply" : "Post comment"}
            </Button>
          </div>
        </>}>
          <div className="px-[18px] pt-3.5">
            {/* Floated, so Write and Preview share its line. */}
            <label htmlFor={fieldId} className={`${parentCommentId ? "sm:float-left" : "float-left"} mr-4 flex min-h-8 items-center font-semibold text-text-primary pointer-coarse:min-h-11`}>
              {parentCommentId ? "Your reply in this thread" : "Your reply"}
            </label>
            <MarkdownField>
            <MentionTextarea
              workspaceId={workspaceId}
              registration={form.register("body")}
              value={body}
              onInsert={(value) => form.setValue("body", value, { shouldDirty: true, shouldValidate: true })}
              id={fieldId}
              placeholder="Use @ to mention someone, or drop a file here"
              rows={3}
              maxLength={5000}
              disabled={busy}
              aria-invalid={Boolean(form.formState.errors.body)}
              aria-describedby={form.formState.errors.body ? fieldErrorId : undefined}
              className="canopy-inset block max-h-[40vh] w-full resize-y border-0 bg-transparent px-0 py-1.5 text-[1.0625rem] leading-[1.5] text-text-primary placeholder:text-text-muted disabled:opacity-60"
            />
            </MarkdownField>
          </div>
        </AttachmentComposer>
      </div>
      {form.formState.errors.body ? (
        <p id={fieldErrorId} role="alert" className="mt-2 text-sm text-danger">Write a {parentCommentId ? "reply" : "comment"} of up to 5,000 characters, or attach a file.</p>
      ) : null}
      {blocked && uploadBlocker(uploader) ? <p role="alert" className="mt-2 text-sm text-danger">{uploadBlocker(uploader)}</p> : null}
      {serverError ? <p role="alert" className="mt-2 border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{serverError}</p> : null}
      {posted && !parentCommentId ? <p role="status" className="mt-2 text-sm font-semibold text-success">Comment posted.</p> : null}
    </form>
  );
}
