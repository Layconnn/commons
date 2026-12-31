"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { SlashPlace } from "@repo/validators/slash";
import { PollDialog, type PollPlace } from "@/components/poll/PollDialog";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import type { SlashAction } from "@/lib/slash/parse";

import { DecideDialog, RemindPickerDialog } from "./SlashDialogs";
import { SlashHelpDialog } from "./SlashHelpDialog";
import { useSlashRunner, type SlashPlaceIds } from "./useSlashRunner";

// Runs the commands a SlashMenu hands it and shows what happened: a
// confirmation, a refusal from the server (FR-55), or the dialog a command
// opens. Mounted on the first command, so composers carry no command
// machinery until someone uses it.

export type SlashRequest = { seq: number; action: SlashAction; text: string; postNow: boolean };

const WHERE: Record<SlashPlace, string> = { channel: "this channel", direct: "this conversation", discussion: "this discussion" };
const CONFIRMATION_MS = 12_000;

export function SlashActions({ ids, timeZone, request, text, quiet, onRan, onDialogClosed }: {
  ids: SlashPlaceIds;
  timeZone: string;
  request: SlashRequest | null;
  // The composer's text now: a refusal shows while the text it explains stays.
  text: string;
  // Another message is showing (a refusal found before running).
  quiet: boolean;
  onRan: () => void;
  onDialogClosed: () => void;
}) {
  const runner = useSlashRunner(ids, timeZone);
  const { notice, setNotice, dialog, setDialog, run } = runner;
  const [noticeFor, setNoticeFor] = useState<string | null>(null);
  const handled = useRef(0);

  // Each request runs once.
  useEffect(() => {
    if (!request || request.seq === handled.current) return;
    handled.current = request.seq;
    setNoticeFor(request.text);
    void run(request.action, { onRan, text: request.text, postNow: request.postNow });
  }, [request, run, onRan]);

  useEffect(() => {
    if (notice?.tone !== "status") return;
    const timer = window.setTimeout(() => setNotice(null), CONFIRMATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);

  const shown = !quiet && notice && (notice.tone === "status" || noticeFor === text) ? notice : null;
  const dialogError = notice?.tone === "error" ? notice.text : null;
  const closeDialog = () => { setDialog(null); onDialogClosed(); };
  const pollPlace: PollPlace = ids.conversationId ? { conversationId: ids.conversationId } : { discussionId: ids.discussionId!, parentCommentId: ids.parentCommentId ?? null };

  return <>
    {shown ? <p role={shown.tone === "error" ? "alert" : "status"} className={`m-0 mr-auto min-w-0 max-w-full text-[0.8125rem] leading-5 wrap-anywhere ${shown.tone === "error" ? "text-danger" : "text-text-secondary"}`}>
      {shown.text}
      {shown.link ? <>{" "}<Link href={shown.link.href} className="font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{shown.link.label}</Link></> : null}
    </p> : null}
    {runner.pending ? <span role="status" className="sr-only">Running the command...</span> : null}

    {dialog?.type === "help" ? <SlashHelpDialog place={ids.place} onClose={closeDialog} /> : null}
    {dialog?.type === "decide" ? <DecideDialog
      where={WHERE[ids.place]}
      busy={runner.pending}
      error={dialogError}
      onClose={closeDialog}
      onPropose={(question) => void runner.proposeDecision(question, { onRan })}
    /> : null}
    {dialog?.type === "remind" ? <RemindPickerDialog
      target={dialog.target.kind === "me" ? { kind: "me" } : { kind: "channel", label: `#${dialog.target.name}` }}
      unclear={dialog.unclear}
      text={dialog.text}
      timeZone={timeZone}
      busy={runner.pending}
      error={dialogError}
      onClose={closeDialog}
      onPick={(at, value) => void runner.remind(dialog.target, at, value, { onRan })}
    /> : null}
    {/* /poll opens the poll dialog prefilled (FR-50); posting from it clears the composer. */}
    {dialog?.type === "poll" ? <DialogLayer><PollDialog
      key={dialog.key}
      workspaceId={ids.workspaceId}
      place={pollPlace}
      initial={{ question: dialog.question, options: dialog.options }}
      onClose={closeDialog}
      onPosted={() => { setNotice({ tone: "status", text: "Poll posted." }); onRan(); }}
    /></DialogLayer> : null}
  </>;
}
