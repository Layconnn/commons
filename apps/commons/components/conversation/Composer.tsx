"use client";

import { ArrowUp, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useForm } from "react-hook-form";

import type { ConversationKind } from "@repo/validators/conversation";
import { MESSAGE_MAX } from "@repo/validators/message";
import { MarkdownField } from "@/components/common/MarkdownField";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { useConversationStore } from "@/hooks/useConversation";
import { clearDraft, readDraft, writeDraft } from "@/lib/live/drafts";
import { ERROR_COPY } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";
import { useTypingEmitter } from "@/hooks/useTypingEmitter";
import { PollButton } from "@/components/poll/PollButton";
import { SendLaterButton } from "@/components/scheduling/SendLaterButton";
import { SlashMenu } from "@/components/slash/SlashMenu";
import { ReplyingTo } from "./QuoteBlock";

// The message composer (F5, FR-16): Markdown, mentions and files; Enter sends,
// Shift+Enter adds a line, Up edits the last message, Esc cancels a reply.
// The text clears at once and the message shows as sending; a failed send
// stays in the log with "Not sent. Retry". The unsent draft is kept per
// conversation in this tab.
export type ComposerProps = {
  workspaceId: string;
  conversationId: string;
  kind: ConversationKind;
  // "#design" or "Ada Lovelace", for the placeholder and labels.
  label: string;
  disabled?: boolean;
};

// Counts appear when a message nears the limit.
const COUNT_FROM = MESSAGE_MAX - 500;

export const conversationDraftKey = (conversationId: string) => `commons-draft:conversation:${conversationId}`;

export function Composer({ workspaceId, conversationId, kind, label, disabled = false }: ComposerProps) {
  const store = useConversationStore();
  const guest = useViewerIsGuest();
  const fieldId = useId();
  const form = useForm<{ body: string }>({ defaultValues: { body: "" } });
  const body = form.watch("body");
  const uploader = useUploader(workspaceId);
  const fallbackSend = trpc.message.send.useMutation();
  const addMembers = trpc.channel.addMembers.useMutation();
  const [problem, setProblem] = useState<string | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const storageKey = conversationDraftKey(conversationId);
  const replyTo = store?.replyTo ?? null;
  const notices = store?.notices ?? null;

  const setBody = (text: string) => form.setValue("body", text, { shouldDirty: true });
  const focusField = () => requestAnimationFrame(() => wrapper.current?.querySelector("textarea")?.focus());
  const clear = () => {
    form.reset({ body: "" });
    uploader.reset();
    clearDraft(storageKey);
    setProblem(null);
  };

  // H3 slots (composer hooks): real-time rows replace their own placeholder with one line.
  const typing = useTypingEmitter({ workspaceId, conversationId, enabled: !disabled });
  // /H3 slots

  // The draft survives a reload or leaving the conversation (live updates FR-16).
  // Restored before the field can be typed in, or it would replace that text.
  useLayoutEffect(() => {
    const saved = readDraft(storageKey);
    form.reset({ body: saved });
  }, [form, storageKey]);
  useEffect(() => { writeDraft(storageKey, body); }, [storageKey, body]);

  // Reply moves focus to the composer.
  useEffect(() => { if (replyTo) focusField(); }, [replyTo]);

  const submit = () => {
    const text = form.getValues("body");
    const attachmentIds = uploader.attachmentIds;
    if (disabled || (!text.trim() && !attachmentIds.length)) return;
    const blocker = uploadBlocker(uploader);
    if (blocker) { setProblem(blocker); return; }
    if (text.length > MESSAGE_MAX) { setProblem(`Keep messages under ${MESSAGE_MAX.toLocaleString("en-US")} characters.`); return; }
    const attachments = uploader.items.flatMap((item) => (item.status === "ready" && item.attachmentId ? [{ id: item.attachmentId, fileName: item.fileName, contentType: item.contentType, size: item.size }] : []));
    clear();
    typing.onSent();
    focusField();
    if (store) {
      void store.send({ body: text, replyTo, attachmentIds, attachments });
      return;
    }
    fallbackSend.mutate({ workspaceId, conversationId, body: text, clientNonce: crypto.randomUUID(), ...(attachmentIds.length ? { attachmentIds } : {}) }, {
      onError: () => { setBody(text); setProblem(ERROR_COPY.sendFailed.replace(" Retry", " Try again.")); },
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const field = event.target as HTMLElement;
    if (field.tagName !== "TEXTAREA" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    // The mention list is open: its keys win.
    if (field.getAttribute("aria-controls")) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    } else if (event.key === "ArrowUp" && !form.getValues("body") && store?.lastOwnId) {
      event.preventDefault();
      store.setEditingId(store.lastOwnId);
    } else if (event.key === "Escape" && replyTo) {
      event.preventDefault();
      store?.setReplyTo(null);
    }
  };

  const left = MESSAGE_MAX - body.length;
  const busy = disabled || fallbackSend.isPending;
  return <div ref={wrapper} onKeyDown={onKeyDown} className="min-w-0">
    {notices ? <MentionNotice
      notices={notices}
      channel={kind === "PUBLIC_CHANNEL" ? label.replace(/^#/, "") : null}
      adding={addMembers.isPending}
      failed={Boolean(addMembers.error)}
      onAdd={() => addMembers.mutate({ workspaceId, conversationId, userIds: notices.notInConversation.map((person) => person.id) }, { onSuccess: () => store?.dismissNotices() })}
      onDismiss={() => { addMembers.reset(); store?.dismissNotices(); }}
    /> : null}
    <form
      onSubmit={(event) => { event.preventDefault(); submit(); }}
      noValidate
      aria-label={`Message ${label}`}
      className="min-w-0 rounded-xl border border-control-border bg-surface px-2.5 pb-2 pt-2 shadow-sm transition-colors focus-within:border-brand-link sm:px-3"
    >
      {replyTo && store ? <ReplyingTo message={replyTo} onCancel={() => { store.setReplyTo(null); focusField(); }} /> : null}
      <label htmlFor={fieldId} className="sr-only">Message {label}</label>
      <AttachmentComposer uploader={uploader} disabled={busy}>
        <MarkdownField>
          <MentionTextarea
            workspaceId={workspaceId}
            registration={{ ...form.register("body"), onChange: (event) => { typing.onInput(); return form.register("body").onChange(event); } }}
            value={body}
            onInsert={(value) => setBody(value)}
            id={fieldId}
            placeholder={`Message ${label}`}
            rows={2}
            maxLength={MESSAGE_MAX}
            disabled={busy}
            aria-describedby={`${fieldId}-hint`}
            className="max-h-[40vh] min-h-12 w-full resize-none rounded-lg border border-transparent bg-transparent px-1.5 py-1.5 text-[0.9375rem] leading-6 text-text-primary placeholder:text-text-muted !outline-none disabled:opacity-60"
          />
        </MarkdownField>
      </AttachmentComposer>
      {problem ? <p role="alert" className="m-0 mt-1 text-sm text-danger">{problem}</p> : null}
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2">
        <p id={`${fieldId}-hint`} className="m-0 text-xs text-text-muted">
          {left <= MESSAGE_MAX - COUNT_FROM ? <span className={left < 0 ? "text-danger" : ""}>{left.toLocaleString("en-US")} characters left · </span> : null}
          <span className="max-sm:hidden">Enter to send · Shift+Enter for a new line · @ to mention</span>
        </p>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {/* H3 slots (composer): real-time rows replace their own placeholder with one line. */}
          {guest ? null : <>
          <PollButton workspaceId={workspaceId} conversationId={conversationId} disabled={disabled} />
          <SendLaterButton workspaceId={workspaceId} target={{ conversationId }} body={body} disabled={disabled} onScheduled={clear} />
          <SlashMenu workspaceId={workspaceId} place={kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? "channel" : "direct"} conversationId={conversationId} text={body} onReplace={setBody} onRan={clear} />
          </>}
          {/* /H3 slots */}
          <button
            type="submit"
            disabled={busy || (!body.trim() && !uploader.attachmentIds.length)}
            aria-label="Send message"
            title="Send (Enter)"
            className="inline-flex size-9 items-center justify-center rounded-lg bg-brand-action text-on-brand-action transition-colors hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-45"
          ><ArrowUp size={17} aria-hidden="true" /></button>
        </div>
      </div>
    </form>
  </div>;
}

// After a send that mentions someone outside the conversation (FR-23):
// "Ada isn't in #design. Add them?" or "Ada can't see this conversation."
function MentionNotice({ notices, channel, adding, failed, onAdd, onDismiss }: {
  notices: { notInConversation: Array<{ id: string; label: string }>; cannotSee: Array<{ id: string; label: string }> };
  channel: string | null;
  adding: boolean;
  failed: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const names = (people: Array<{ label: string }>) => people.map((person) => person.label).join(", ").replace(/, ([^,]*)$/, " and $1");
  return <div role="status" className="mb-2 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[0.8125rem] leading-5 text-text-primary">
    <p className="m-0 min-w-0 flex-1">
      {notices.notInConversation.length && channel ? ERROR_COPY.notInChannel(names(notices.notInConversation), channel).replace(" isn't", notices.notInConversation.length > 1 ? " aren't" : " isn't") : null}
      {notices.cannotSee.length ? <> {ERROR_COPY.cannotSee(names(notices.cannotSee))}</> : null}
      {failed ? <span className="text-danger"> Couldn&apos;t add them. Please try again.</span> : null}
    </p>
    {notices.notInConversation.length && channel ? <>
      <button type="button" onClick={onAdd} disabled={adding} className="min-h-8 rounded-lg bg-brand-action px-3 text-xs font-semibold text-on-brand-action hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">{adding ? "Adding…" : "Add"}</button>
      <button type="button" onClick={onDismiss} className="min-h-8 rounded-lg px-3 text-xs font-semibold text-text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Don&apos;t add</button>
    </> : <button type="button" onClick={onDismiss} aria-label="Dismiss" className="grid size-8 place-items-center rounded-lg text-text-muted hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"><X size={14} aria-hidden="true" /></button>}
  </div>;
}
