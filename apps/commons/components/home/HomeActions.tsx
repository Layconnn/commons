"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";

import { itemActions, textAction } from "@/components/home/styles";
import { Button, ButtonLink } from "@/components/ui/Button";
import { useDecisionReviews, useReviewActions } from "@/hooks/useDecisionReviews";
import { trpc } from "@/lib/trpc/api-client";

// Acting from Home (#181): answer a review request or reply to a mention
// without opening the item. Both use the endpoints the item's own page uses,
// so the same rules apply (the review answers one proposal version; replies
// follow the thread's nesting limit).

type ErrorLike = { data?: { code?: string } | null } | null;
const code = (error: ErrorLike) => error?.data?.code;

// The two answers are the row's main action, so they keep the full height.
const big = "min-h-11";
// An answer and what can follow it need the whole row, or the words beside them are squeezed.
const below = "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5 @2xl:col-span-full";
const ANSWER = { APPROVED: "You approved this", OBJECTED: "You objected", DISAGREE_COMMIT: "You disagreed and committed" } as const;

// `answered`: the list keeps the item after an answer. It then says what the
// answer was, and "Change my answer" shows both buttons again; a second answer
// replaces the first (arch redesign FRD, FR-26). `decide`: the viewer may also
// decide the proposal.
export function ReviewActions({ workspaceId, decisionId, version, href, title, answered = false, onAnswered, decide = false }: {
  workspaceId: string;
  decisionId: string;
  version: number;
  href: string;
  title: string;
  answered?: boolean;
  onAnswered?: () => void;
  decide?: boolean;
}) {
  const { respond } = useReviewActions(workspaceId, decisionId);
  // The answer on record, also when it is changed in another tab, and whether
  // it can still change. The mutation has just filled this query.
  const reviews = useDecisionReviews(workspaceId, decisionId, answered);
  const [step, setStep] = useState<"choose" | "object" | "answered">("choose");
  const [answer, setAnswer] = useState<keyof typeof ANSWER>("APPROVED");
  const [note, setNote] = useState("");
  const noteId = useId();
  const answerId = useId();

  const send = (response: "APPROVED" | "OBJECTED") => {
    respond.mutate(
      { workspaceId, decisionId, expectedVersion: version, response, ...(response === "OBJECTED" ? { note: note.trim() } : {}) },
      { onSuccess: () => { setAnswer(response); setStep("answered"); onAnswered?.(); } },
    );
  };
  const onObject = (event: FormEvent) => {
    event.preventDefault();
    if (note.trim()) send("OBJECTED");
  };

  const problem = respond.error
    ? code(respond.error) === "CONFLICT"
      ? <>This proposal changed since you loaded it. <Link href={href} className="font-medium underline">Open it</Link> to see what changed.</>
      : code(respond.error) === "NOT_FOUND"
        ? "Your review is no longer needed on this proposal."
        : "Could not send your review. Please try again."
    : null;
  const alert = problem ? <p role="alert" className="m-0 w-full text-sm text-danger @2xl:text-right">{problem}</p> : null;

  if (answered && step === "answered") {
    const viewer = reviews.data?.viewer;
    const state = viewer?.review?.state;
    return <div className={below}>
      <p id={answerId} role="status" className="m-0 font-semibold text-success">{ANSWER[state && state in ANSWER ? state as keyof typeof ANSWER : answer]}</p>
      {/* Focus follows the button that was pressed, which is gone. */}
      {viewer && !viewer.canRespond ? null : <button type="button" autoFocus aria-describedby={answerId} className={textAction} aria-label={`Change my answer: ${title}`} onClick={() => { respond.reset(); setStep("choose"); }}>Change my answer</button>}
      {decide ? <ButtonLink href={href} variant="secondary">Open decision</ButtonLink> : null}
    </div>;
  }

  if (step === "object") {
    return <form onSubmit={onObject} className="flex min-w-0 flex-col gap-2 @2xl:col-span-full">
      <label htmlFor={noteId} className="font-semibold text-text-primary">Why do you object?</label>
      <textarea
        id={noteId}
        autoFocus
        rows={3}
        maxLength={2000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        className="min-h-20 w-full resize-y rounded-sm border border-control-border bg-surface px-3.5 py-2.5 text-text-primary placeholder:text-text-muted"
        placeholder="Say what would need to change"
      />
      <div className="mt-1 flex flex-wrap justify-end gap-2.5">
        {alert}
        <Button variant="ghost" disabled={respond.isPending} onClick={() => { setStep("choose"); respond.reset(); }}>Cancel</Button>
        <Button type="submit" variant="danger" disabled={respond.isPending || !note.trim()}>{respond.isPending ? "Sending..." : "Send objection"}</Button>
      </div>
    </form>;
  }

  return <div className={answered ? below : itemActions}>
    {alert}
    {answered ? <Button variant="ghost" autoFocus disabled={respond.isPending} onClick={() => { respond.reset(); setStep("answered"); }}>Keep my answer</Button> : null}
    <Button variant="secondary" className={big} disabled={respond.isPending} aria-label={`Object to ${title}`} onClick={() => { respond.reset(); setStep("object"); }}>Object</Button>
    <Button variant="primary" className={big} disabled={respond.isPending} aria-label={`Approve ${title}`} onClick={() => send("APPROVED")}>{respond.isPending ? "Approving..." : "Approve"}</Button>
  </div>;
}

export function QuickReply({ discussionId, parentCommentId, actor, onReplied }: {
  discussionId: string;
  parentCommentId: string | null;
  actor: string | null;
  onReplied: () => void;
}) {
  const utils = trpc.useUtils();
  const [body, setBody] = useState("");
  const inputId = useId();
  // One key per reply text, so a retry after a network error never posts twice.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const create = trpc.comment.create.useMutation({
    onSuccess: () => {
      setBody("");
      attempt.current = null;
      onReplied();
      void utils.comment.invalidate();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = body.trim();
    if (!text || create.isPending) return;
    if (attempt.current?.body !== text) attempt.current = { body: text, key: crypto.randomUUID() };
    create.mutate({ discussionId, body: text, idempotencyKey: attempt.current.key, ...(parentCommentId ? { parentCommentId } : {}) });
  };

  const problem = create.error
    ? code(create.error) === "NOT_FOUND" || code(create.error) === "FORBIDDEN"
      ? "This discussion is no longer available to you."
      : "Could not send your reply. Your text is still here."
    : null;

  return <form onSubmit={submit} className="m-0">
    <div className="flex items-stretch gap-2.5">
      <label htmlFor={inputId} className="sr-only">Reply to {actor ?? "this"}</label>
      <input
        id={inputId}
        value={body}
        maxLength={5000}
        onChange={(event) => setBody(event.target.value)}
        placeholder={actor ? `Reply to ${actor}` : "Reply"}
        autoComplete="off"
        className="min-h-11 min-w-0 flex-1 rounded-sm border border-control-border bg-surface px-3.5 text-text-primary placeholder:text-text-muted"
      />
      <Button type="submit" variant="secondary" className={big} disabled={!body.trim() || create.isPending}>{create.isPending ? "Sending..." : "Reply"}</Button>
    </div>
    <p role={problem ? "alert" : "status"} className={`m-0 mt-1.5 text-sm empty:mt-0 ${problem ? "text-danger" : "text-text-muted"}`}>{problem ?? (create.isSuccess ? "Reply sent." : "")}</p>
  </form>;
}
