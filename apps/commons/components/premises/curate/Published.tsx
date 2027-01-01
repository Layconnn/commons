"use client";

import { useState } from "react";
import type { CuratedPremise } from "@repo/validators/premise";

import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { premiseNumber } from "@/lib/premises/name";
import { premiseDayText } from "@/lib/premises/words";
import { trpc } from "@/lib/trpc/api-client";
import { ChangeDialog } from "./ChangeDialog";
import { LastChange } from "./LastChange";
import { AnswerPill, problemText, SourceLink, useRefreshCurator } from "./shared";

// More than one in five "Not about this": the words match too much (TDD, "For the curator").
export const wordsNeedALook = (notices: CuratedPremise["notices"]) => notices !== null && notices.notAbout / notices.answered > 0.2;

function Matching({ premise }: { premise: CuratedPremise }) {
  const refresh = useRefreshCurator();
  const save = trpc.premiseCurator.setMatching.useMutation({ onSettled: () => refresh() });
  const on = save.isPending ? save.variables.on : premise.matchingOn;
  return <div className="min-w-0">
    <div className="flex min-h-9 items-center gap-2.5 text-sm">
      <button type="button" role="switch" aria-checked={on} aria-label={`Show notices for ${premiseNumber(premise.number)}`} disabled={save.isPending} onClick={() => save.mutate({ number: premise.number, on: !premise.matchingOn })}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-control-border transition-colors duration-150 motion-reduce:transition-none ${on ? "bg-brand-action" : "bg-surface-active"}`}>
        <span aria-hidden="true" className={`inline-block size-4 rounded-full transition-transform duration-150 motion-reduce:transition-none ${on ? "translate-x-[23px] bg-on-brand-action" : "translate-x-[3px] bg-text-secondary"}`} />
      </button>
      <span aria-hidden="true" className="text-text-secondary">{on ? "Notices on" : "Notices off"}</span>
    </div>
    {save.error ? <p role="alert" className="mt-1 text-sm text-danger">{problemText(save.error, "Could not save this. Try again.")}</p> : null}
  </div>;
}

export function Published({ premises, onMessage }: { premises: CuratedPremise[]; onMessage: (message: string) => void }) {
  const [changing, setChanging] = useState<number | null>(null);
  const target = premises.find((premise) => premise.number === changing);
  return <>
    {premises.some((premise) => premise.blocked) ? <p className="mt-2 max-w-[72ch] text-sm text-text-muted">An answer can go back to “Still true” only while a daily check watches it. If a fact here is wrong, switch its notices off.</p> : null}
    <ul aria-label="Published facts" className="m-0 mt-4 list-none border border-border bg-surface p-0">
      {premises.map((premise) => <li key={premise.number} className="grid min-w-0 gap-x-6 gap-y-3 border-t border-border px-4 py-4 first:border-t-0 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center min-[1400px]:grid-cols-[minmax(0,1fr)_15rem_9.5rem_minmax(11rem,auto)]">
        <div className="min-w-0">
          <h3 className="m-0 text-base font-semibold text-text-primary wrap-anywhere">{premise.statement}</h3>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-text-muted">
            <span>{premiseNumber(premise.number)}</span><AnswerPill answer={premise.answer} />
            {premise.changedOn ? <span>since {premiseDayText(premise.changedOn)}</span> : null}
            <SourceLink href={premise.sourceUrl}>Source<span className="sr-only"> of {premiseNumber(premise.number)}</span></SourceLink>
          </p>
        </div>
        <div className="min-w-0 text-sm text-text-secondary">
          {premise.notices ? <>
            <p>{premise.notices.answered} notices answered, {premise.notices.notAbout} “Not about this”</p>
            {wordsNeedALook(premise.notices) ? <StatusPill tone="attention" className="mt-1.5">Check these words</StatusPill> : null}
          </> : <p className="text-text-muted">Fewer than 10 notices answered</p>}
        </div>
        <Matching premise={premise} />
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          {premise.lastChange ? <LastChange key={premise.lastChange.changeId} change={premise.lastChange} onDone={onMessage} /> : null}
          {premise.blocked ? null : <Button size="sm" onClick={() => setChanging(premise.number)}>Change the answer<span className="sr-only"> to {premiseNumber(premise.number)}</span></Button>}
        </div>
      </li>)}
    </ul>
    {target ? <ChangeDialog premise={target} onClose={() => setChanging(null)} onDone={(message) => { setChanging(null); onMessage(message); }} /> : null}
  </>;
}
