"use client";

import { LoaderCircle, SendHorizontal, UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { EmptyState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PresenceDot } from "@/components/presence/PresenceDot";
import { decodeDraftKey } from "@/lib/realtime/codecs";
import { EMPTY_COPY, ERROR_COPY, conversationLabel } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";
import type { ConversationPerson } from "@repo/validators/conversation";
import { MESSAGE_MAX } from "@repo/validators/message";

import { conversationPath, directError, directFieldClasses } from "./useDirect";

// A direct or group message before its first message (real time FRD, F4,
// FR-11 to FR-13): nothing exists yet, so nothing shows in anyone's sidebar.
// The first send creates the conversation (direct.sendFirst) and opens it.
// If the conversation appears meanwhile (the other person wrote first), the
// draft opens it instead: direct.open runs again on load and on each send.

function nonce(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function DirectDraft({ workspaceId, draftKey, viewer }: {
  workspaceId: string;
  draftKey: string;
  // The signed-in member, for "message yourself".
  viewer: { label: string } | null;
}) {
  const router = useRouter();
  const id = useId();
  const userIds = decodeDraftKey(draftKey);
  const [participants, setParticipants] = useState<ConversationPerson[] | null>(null);
  const [body, setBody] = useState("");
  const pendingNonce = useRef<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const open = trpc.direct.open.useMutation({
    onSuccess: (result) => {
      if (result.draftKey === null) router.replace(conversationPath(workspaceId, result.conversationId));
      else setParticipants(result.participants);
    },
  });
  const sendFirst = trpc.direct.sendFirst.useMutation({
    onSuccess: (result) => {
      pendingNonce.current = null;
      router.replace(conversationPath(workspaceId, result.conversationId));
    },
  });
  const ids = userIds?.join(",") ?? null;
  const openMutate = open.mutate;

  useEffect(() => {
    if (ids === null) return;
    openMutate({ workspaceId, userIds: ids ? ids.split(",") : [] });
  }, [ids, workspaceId, openMutate]);

  useEffect(() => {
    if (participants) textareaRef.current?.focus();
  }, [participants]);

  if (!userIds) return <EmptyState title="Conversation not found" description="This link doesn't point to a conversation. Start a new message from the sidebar." />;
  if (open.error) return <EmptyState title="Conversation not available" description={directError(open.error, "Could not open the conversation. Please try again.") ?? ""} />;
  if (!participants) return <p role="status" className="flex items-center gap-2 py-6 text-sm text-text-muted"><LoaderCircle size={15} aria-hidden="true" className="animate-spin" /> Opening conversation…</p>;

  const self = participants.length === 0;
  const kind = participants.length > 1 ? "GROUP" : "DIRECT";
  const label = conversationLabel({ kind, name: null, others: participants, self: viewer });
  const intro = self ? EMPTY_COPY.self : EMPTY_COPY.direct(label);

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (sendFirst.isPending || !body.trim()) return;
    // One nonce per message: a retry after a network error is stored once (NFR-12).
    pendingNonce.current ??= nonce();
    sendFirst.mutate({ workspaceId, userIds, body, clientNonce: pendingNonce.current });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };
  // "Not sent. Retry" (FRD, States and copy), with Retry as the button.
  const sendError = sendFirst.error ? directError(sendFirst.error, ERROR_COPY.sendFailed) : null;
  const retryable = sendError === ERROR_COPY.sendFailed;

  return <div className="flex min-h-[calc(100dvh-221px)] min-[801px]:min-h-[calc(100dvh-161px)] w-full min-w-0 flex-col">
    <header className="min-w-0 border-b border-border-subtle pb-3">
      <div className="flex min-w-0 items-center gap-3 pt-1">
        {kind === "GROUP" ? <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-active text-brand-link"><UsersRound size={17} /></span>
          : <span className="relative shrink-0">
            <UserAvatar name={participants[0]?.label ?? viewer?.label} photo={participants[0]?.avatarKey} className="size-9" />
            {participants[0] ? <PresenceDot workspaceId={workspaceId} userId={participants[0].id} label={participants[0].label} className="absolute -bottom-0.5 -right-0.5" /> : null}
          </span>}
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold leading-6 text-text-primary">{label}</h1>
          <p className="truncate text-xs text-text-muted">{self ? "Notes to self" : kind === "GROUP" ? `${participants.length + 1} people` : "New conversation"}</p>
        </div>
      </div>
    </header>
    <div className="flex min-h-0 flex-1 flex-col justify-end py-8">
      <div className="flex items-start gap-3">
        {kind === "DIRECT" ? <UserAvatar name={participants[0]?.label ?? viewer?.label} photo={participants[0]?.avatarKey} className="size-12 text-sm" /> : null}
        <div className="min-w-0">
          <p className="text-lg font-semibold text-text-primary">{label}</p>
          <p className="mt-1 max-w-prose text-sm leading-6 text-text-secondary">{intro}</p>
        </div>
      </div>
    </div>
    <footer className="sticky bottom-0 min-w-0 bg-canvas pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
      <form onSubmit={send} aria-label={`Message ${label}`} className="rounded-xl border border-control-border bg-surface p-2 focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring/25">
        <label htmlFor={`${id}-body`} className="sr-only">Message {label}</label>
        <textarea id={`${id}-body`} ref={textareaRef} value={body} rows={2} maxLength={MESSAGE_MAX}
          onChange={(event) => { setBody(event.target.value); pendingNonce.current = null; if (sendFirst.error) sendFirst.reset(); }}
          onKeyDown={onKeyDown} placeholder={`Message ${label}`} aria-describedby={`${id}-hint`}
          className={`${directFieldClasses} max-h-60 min-h-12 resize-none border-0 bg-transparent px-2 focus-visible:ring-0`} />
        <div className="flex items-center justify-between gap-2 px-1">
          <p id={`${id}-hint`} className="hidden text-xs text-text-muted sm:block">Enter to send, Shift+Enter for a new line</p>
          <button type="submit" disabled={sendFirst.isPending || !body.trim()} aria-label="Send"
            className="ml-auto grid size-9 place-items-center rounded-lg bg-brand-action text-on-brand-action hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50">
            {sendFirst.isPending ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : <SendHorizontal size={16} aria-hidden="true" />}
          </button>
        </div>
      </form>
      {sendError ? <p role="alert" className="mt-2 flex items-center gap-2 text-sm text-danger">
        {retryable ? "Not sent." : sendError}
        {retryable ? <button type="button" onClick={() => send()} className="min-h-6 font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring">Retry</button> : null}
      </p> : null}
    </footer>
  </div>;
}
