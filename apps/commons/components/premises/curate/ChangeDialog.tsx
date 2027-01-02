"use client";

import { useId, useState, type FormEvent } from "react";
import type { CuratedPremise } from "@repo/validators/premise";

import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { premiseNumber } from "@/lib/premises/name";
import { trpc } from "@/lib/trpc/api-client";
import { useFocusNext } from "../writing/focus";
import { ChangeFields, checkChange, firstProblem, type ChangeProblems, type ChangeValues } from "./ChangeFields";
import { AnswerPill, nextWords, problemText, useRefreshCurator } from "./shared";

// Changing an answer without a finding: a reader's report, or a fact that is
// true again (FR-26).
export function ChangeDialog({ premise, onClose, onDone }: { premise: CuratedPremise; onClose: () => void; onDone: (message: string) => void }) {
  // What was on screen when it opened: another tab may move the answer meanwhile, and then the server refuses.
  const [from] = useState(premise.answer);
  const to = from === "HOLDS" ? "NO_LONGER" : "HOLDS";
  const [values, setValues] = useState<ChangeValues>({ changedOn: new Date().toISOString().slice(0, 10), summary: "", sourceUrl: premise.sourceUrl });
  const [problems, setProblems] = useState<ChangeProblems>({});
  const id = useId();
  const focusNext = useFocusNext();
  const refresh = useRefreshCurator();
  const impact = trpc.premiseCurator.impact.useQuery({ number: premise.number });
  const change = trpc.premiseCurator.changeByHand.useMutation({ onSuccess: async () => { onDone(`${premiseNumber(premise.number)} is changed. You can undo it for 10 minutes.`); await refresh(); } });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (change.isPending) return;
    const checked = checkChange(values);
    setProblems(checked.problems);
    if (checked.values) change.mutate({ number: premise.number, answer: to, ...checked.values });
    else focusNext(`${id}-${firstProblem(checked.problems)}`);
  };

  return <DialogLayer><Modal title={`Change the answer to ${premiseNumber(premise.number)}`} description={premise.statement} onClose={onClose} busy={change.isPending}>
    <form onSubmit={submit} noValidate aria-label="Change the answer">
      <dl className="mb-5 grid grid-cols-2 gap-4 text-sm">
        <div><dt className="text-text-muted">Answer now</dt><dd className="mt-1"><AnswerPill answer={from} /></dd></div>
        <div><dt className="text-text-muted">It becomes</dt><dd className="mt-1"><AnswerPill answer={to} /></dd></div>
      </dl>
      <ChangeFields id={id} values={values} problems={problems} onChange={setValues} />
      <p className="mt-5 text-sm text-text-secondary"><strong className="font-semibold text-text-primary">What happens next.</strong> {impact.data ? nextWords(impact.data, to) : impact.isError ? "We could not count the decisions that rest on it. The public answer changes now, and you can undo for 10 minutes." : "Counting the decisions that rest on it…"}</p>
      {change.error ? <p role="alert" className="mt-3 text-sm text-danger">{problemText(change.error, "Could not change it. Nothing was published. Try again.")}</p> : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={change.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={change.isPending}>{change.isPending ? "Changing..." : "Change and publish"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}
