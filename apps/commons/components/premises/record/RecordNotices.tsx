"use client";

import { useState } from "react";

import { type DecisionNoticeView } from "@repo/validators/premise";
import { decisionError } from "@/components/decision/decisionUI";
import { recordHeading } from "@/components/decision/recordStyles";
import { PremiseNotice } from "@/components/premises/writing/PremiseNotice";
import { savedAnswer } from "@/components/premises/writing/initialAnswers";
import type { NoticeAnswer } from "@/components/premises/writing/types";
import { usePremiseActions } from "@/hooks/usePremiseActions";
import { useAuth } from "@/hooks/useAuth";
import { useDecisionDetail } from "@/hooks/useDecision";

// The facts in a saved decision that are no longer true (Public Premises
// FR-68), for everyone who reads it, and answerable by whoever can edit its
// reasons. Nothing renders without one. It reads the record that the page has
// already loaded, so it updates with it.

function SavedNotice({ workspaceId, decisionId, version, notice, viewerId, canAnswer }: { workspaceId: string; decisionId: string; version: number; notice: DecisionNoticeView; viewerId?: string; canAnswer: boolean }) {
  const { answer: save } = usePremiseActions(workspaceId, decisionId);
  const saved = savedAnswer(notice, viewerId);
  // "Change answer" opens the question again here; the saved answer stands
  // until there is another.
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<{ text: string; open: boolean } | null>(null);
  const onAnswer = (answer: NoticeAnswer | null) => {
    if (!answer) { setAsking(true); return; }
    save.mutate({ workspaceId, decisionId, expectedVersion: version, number: notice.premise.number, ...(answer.answer === "RELIED" ? { answer: "RELIED", note: answer.note } : { answer: "NOT_ABOUT" }) }, {
      onSuccess: () => { setAsking(false); setDraft(null); },
      onError: () => setAsking(true),
    });
  };
  return <div className="min-w-0">
    <PremiseNotice
      entry={notice.premise} answer={asking ? null : saved} canAnswer={canAnswer && !save.isPending}
      draft={draft?.open ? draft.text : null}
      savedDraft={draft?.text ?? (saved?.answer === "RELIED" ? saved.note : "")}
      onAnswer={onAnswer}
      onDraft={(text) => setDraft((now) => (text === null ? { text: now?.text ?? "", open: false } : { text, open: true }))}
    />
    {asking && saved && canAnswer && !save.isPending ? <button type="button" onClick={() => { setAsking(false); setDraft(null); }} className="mt-1 inline-flex min-h-8 items-center rounded-sm text-xs text-text-secondary underline decoration-1 underline-offset-4 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-sm:min-h-11">Keep the answer as it was</button> : null}
    <p role="status" className={save.isPending ? "mt-1 text-xs text-text-secondary" : "sr-only"}>{save.isPending ? "Saving your answer…" : ""}</p>
    {save.error ? <p role="alert" className="mt-1 text-sm text-danger">{save.error.data?.code === "CONFLICT" ? save.error.message : decisionError(save.error, "Your answer could not be saved. Please try again.")}</p> : null}
  </div>;
}

export function RecordNotices({ workspaceId, decisionId, version, canAnswer }: {
  workspaceId: string;
  decisionId: string;
  version: number;
  canAnswer: boolean;
}) {
  const { user } = useAuth();
  const record = useDecisionDetail(workspaceId, decisionId).data;
  const answerable = canAnswer && record?.status !== "SUPERSEDED";
  // "Not about this" takes the notice away for everyone else; whoever can
  // answer keeps one line, to take it back.
  const notices = (record?.premiseNotices ?? []).filter((notice) => notice.answer !== "NOT_ABOUT" || answerable);
  if (!record || !notices.length) return null;
  const open = record.status === "PROPOSED" && notices.some((notice) => !notice.answer);
  return <section aria-labelledby="record-notices-heading" className="min-w-0">
    <h2 id="record-notices-heading" className={recordHeading}>{open ? "Check before you finalize" : "Facts that are no longer true"}</h2>
    <div className="mt-3 space-y-2">
      {notices.map((notice) => <SavedNotice key={notice.premise.number} workspaceId={workspaceId} decisionId={decisionId} version={version} notice={notice} viewerId={user?.id} canAnswer={answerable} />)}
    </div>
  </section>;
}
