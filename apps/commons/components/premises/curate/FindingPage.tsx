"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { PremiseFindingView, PremiseRejectReason } from "@repo/validators/premise";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { premiseNumber } from "@/lib/premises/name";
import { premiseDayText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";
import { useFocusNext } from "../writing/focus";
import { ChangeFields, checkChange, firstProblem, type ChangeProblems } from "./ChangeFields";
import { LastChange } from "./LastChange";
import { AnswerPill, clock, fieldClasses, nextWords, problemText, SourceButton, useGate, useRefreshCurator } from "./shared";
import { TwoStepNeeded } from "./TwoStepNeeded";

// One finding, one screen (Public Premises FR-19 to FR-24). Neither answer is
// styled as the expected one.

export const REJECT_WORDS: Record<PremiseRejectReason, string> = {
  WORDING: "Only the wording changed",
  STILL_TRUE: "It changed, but the statement is still true",
  MISREAD: "Commons read it wrong",
};

export function FindingPage({ findingId }: { findingId: string }) {
  const finding = trpc.premiseCurator.finding.useQuery({ findingId });
  const gate = useGate(finding.error);
  if (gate) return <TwoStepNeeded />;
  if (finding.data) return <Finding finding={finding.data} />;
  return finding.error
    ? <ErrorState title="Could not load this finding" onRetry={() => void finding.refetch()} retrying={finding.isFetching} />
    : <LoadingState label="Loading what the check found" />;
}

const heading = "type-card-title m-0 text-text-primary";

function Finding({ finding }: { finding: PremiseFindingView }) {
  const id = useId();
  const noteId = `${id}-note`;
  const focusNext = useFocusNext();
  const [mode, setMode] = useState<"read" | "confirm" | "reject">("read");
  const [values, setValues] = useState(finding.suggestion);
  const [problems, setProblems] = useState<ChangeProblems>({});
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const refresh = useRefreshCurator();
  // "Already settled" in another tab: the refetch shows what was recorded.
  const settled = { onSettled: () => refresh() };
  const confirm = trpc.premiseCurator.confirm.useMutation(settled);
  const reject = trpc.premiseCurator.reject.useMutation(settled);
  const busy = confirm.isPending || reject.isPending;
  const open = finding.status === "OPEN";
  const error = problemText(confirm.error, "Could not confirm it. Nothing changed. Try again.") ?? problemText(reject.error, "Could not save this. Try again.");

  const send = () => {
    const checked = checkChange(values);
    setProblems(checked.problems);
    if (checked.values) confirm.mutate({ findingId: finding.id, ...checked.values });
    else focusNext(`${id}-${firstProblem(checked.problems)}`);
  };

  return <div className="min-w-0">
    <Link href="/premises/curate" className="mb-4 inline-flex min-h-9 items-center text-sm font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">All facts</Link>
    <PageIntro eyebrow="A check found a change" title="Is this real?" meta={<span className="text-base text-text-primary">{premiseNumber(finding.number)} · {finding.statement}</span>} />
    <p role="status" className={message ? "mt-5 border-l-4 border-success bg-callout px-4 py-3 text-sm text-text-primary" : "sr-only"}>{message}</p>

    <div className="grid min-w-0 gap-8 pt-7 lg:grid-cols-2 lg:gap-12">
      <section aria-labelledby="changed-heading" className="min-w-0">
        <h2 id="changed-heading" className={heading}>What changed</h2>
        <p className="mt-2 max-w-[72ch] text-base text-text-primary wrap-anywhere">{finding.whatChanged}</p>
        <dl className="mt-3 grid max-w-[72ch] gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="min-w-0"><dt className="text-text-muted">Before</dt><dd className="text-text-secondary wrap-anywhere">{finding.before}</dd></div>
          <div className="min-w-0"><dt className="text-text-muted">Now</dt><dd className="text-text-secondary wrap-anywhere">{finding.observed}</dd></div>
        </dl>
        <h2 className={`${heading} mt-6`}>See for yourself</h2>
        <div className="mt-2.5 flex flex-wrap gap-2.5">
          {finding.compareUrl ? <SourceButton href={finding.compareUrl}>Compare the versions</SourceButton> : null}
          <SourceButton href={finding.sourceUrl}>Open the source</SourceButton>
        </div>
      </section>
      <div className="min-w-0">
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-text-muted">{open ? "Answer now" : "Answer before"}</dt><dd className="mt-1"><AnswerPill answer={finding.answer} /></dd></div>
          <div><dt className="text-text-muted">{open ? "If you confirm" : "Answer after"}</dt><dd className="mt-1"><AnswerPill answer={finding.status === "REJECTED" ? finding.answer : finding.answerIfConfirmed} /></dd></div>
        </dl>
        {open ? <>
          <h2 className={`${heading} mt-6`}>What happens next</h2>
          <p className="mt-2 max-w-[72ch] text-base text-text-secondary">{nextWords(finding.impact, finding.answerIfConfirmed)}</p>
        </> : <>
          <h2 className={`${heading} mt-6`}>Settled</h2>
          <p className="mt-2 max-w-[72ch] text-base text-text-secondary">This was settled{finding.settledAt ? ` on ${premiseDayText(new Date(finding.settledAt))} at ${clock(finding.settledAt)}` : ""}. {finding.corrected ? "It was confirmed, and taken back later." : finding.status === "CONFIRMED" ? "It was confirmed." : `Not a real change: ${finding.rejectReason ? REJECT_WORDS[finding.rejectReason].toLowerCase().replace("commons", "Commons") : "no reason was kept"}.`}</p>
          {finding.change && !finding.corrected ? <div className="mt-4"><LastChange change={finding.change} onDone={setMessage} /></div> : null}
        </>}
      </div>
    </div>

    <details className="mt-7 max-w-[72ch] text-sm">
      <summary className="inline-flex min-h-9 cursor-pointer items-center rounded-sm text-text-secondary underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">Technical details</summary>
      <dl className="mt-2 grid gap-2">{Object.entries(finding.details).map(([name, value]) => <div key={name}><dt className="text-text-muted">{name}</dt><dd className="text-text-secondary wrap-anywhere">{value}</dd></div>)}</dl>
    </details>

    {open && mode === "confirm" ? <section aria-label="What to publish" className="mt-7 max-w-[72ch]"><ChangeFields id={id} values={values} problems={problems} onChange={setValues} /></section> : null}
    {open && mode === "reject" ? <section aria-labelledby="why-heading" className="mt-7 max-w-[72ch]">
      <h2 id="why-heading" tabIndex={-1} className={`${heading} rounded-sm`}>Why is it not a real change?</h2>
      <label htmlFor={noteId} className="mt-4 block text-sm font-semibold text-text-primary">A note, if you want to add one</label>
      <textarea id={noteId} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} className={fieldClasses} />
      <div className="mt-4 grid gap-2.5">
        {(Object.keys(REJECT_WORDS) as PremiseRejectReason[]).map((reason) => <Button key={reason} disabled={busy} className="min-h-12 !justify-start text-left" onClick={() => reject.mutate({ findingId: finding.id, reason, ...(note.trim() ? { note: note.trim() } : {}) })}>{REJECT_WORDS[reason]}</Button>)}
      </div>
    </section> : null}

    {error && (open || confirm.error?.data?.code !== "CONFLICT") ? <p role="alert" className="mt-4 text-sm text-danger">{error}</p> : null}
    {/* At the bottom edge on phones, so both answers are always in reach (FR-19). */}
    {open ? <div className="mt-7 flex gap-2.5 border-t border-border bg-canvas py-3 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-5 max-sm:px-5 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {mode === "read" ? <>
        <Button className="min-h-12 min-w-0 flex-1 sm:max-w-60" onClick={() => { setMode("reject"); focusNext("why-heading"); }}>Not a real change</Button>
        <Button variant="primary" className="min-h-12 min-w-0 flex-1 sm:max-w-60" onClick={() => { setMode("confirm"); focusNext(`${id}-summary`); }}>Confirm</Button>
      </> : <>
        <Button className="min-h-12 min-w-0 flex-1 sm:max-w-60" disabled={busy} onClick={() => setMode("read")}>Back</Button>
        {mode === "confirm" ? <Button variant="primary" className="min-h-12 min-w-0 flex-1 sm:max-w-60" disabled={busy} onClick={send}>{confirm.isPending ? "Confirming..." : "Confirm and publish"}</Button> : null}
      </>}
    </div> : null}
  </div>;
}
