"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { DECISION_ASSUMPTIONS_MAX, type AssumptionState } from "@repo/validators/decision";
import type { AppRouter } from "@/server/api/root";
import { Arches, type Reason } from "@/components/arches";
import { ReasonPremiseLine } from "@/components/premises/record/ReasonPremiseLine";
import { FieldNotices, PremiseAnnouncer } from "@/components/premises/writing/FieldNotices";
import { initialAnswers } from "@/components/premises/writing/initialAnswers";
import { LinkPremise } from "@/components/premises/writing/LinkPremise";
import { WatchLine } from "@/components/premises/writing/ReasonsField";
import { reasonFields, reasonId, usePremiseNotices } from "@/components/premises/writing/usePremiseNotices";
import { premiseCode, premiseDay } from "@/components/premises/writing/words";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/hooks/useAuth";
import { useDecisionDetailsActions } from "@/hooks/useDecisionDetails";
import { usePremiseActions } from "@/hooks/usePremiseActions";
import { usePremiseList } from "@/hooks/usePremiseList";
import { MutationError } from "./DecisionDetailsPanel";
import { field, linkAction, recordHeading, select } from "./recordStyles";

type DecisionRecord = inferRouterOutputs<AppRouter>["decision"]["getById"];

// What a decision rests on (arch redesign FRD, FR-27, FR-30 to FR-37; signature
// depth FRD, FR-22): its assumptions as the piers of a bridge. Selecting one
// shows its note and source. Stewards edit them, and link one to a public
// premise (Public Premises FR-29 to FR-31); the server checks the same rules.

// A reason linked to a public premise follows it: no state to set by hand
// (Public Premises FR-30). On a decided decision, linking one that is no longer
// true is "Link only" (FR-31): the decision stands.
const LINK_NOTE = "A premise that is no longer true marks the reason as no longer true. The decision stands.";

type AssumptionDraft = { key: string; id?: string; text: string; state: AssumptionState; note: string; premise: number | null };

function AssumptionsEditor({ record, onDone }: { record: DecisionRecord; onDone: () => void }) {
  const { setAssumptions } = useDecisionDetailsActions(record.workspaceId, record.id);
  const [items, setItems] = useState<AssumptionDraft[]>(() => record.assumptions.map((item): AssumptionDraft => ({ key: item.id, id: item.id, text: item.text, state: item.state, note: item.note ?? "", premise: item.premise?.number ?? null })).concat(record.assumptions.length ? [] : [{ key: "new", text: "", state: "HOLDING", note: "", premise: null }]));
  const [counter, setCounter] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const update = (key: string, change: Partial<AssumptionDraft>) => setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));
  const { user } = useAuth();
  const reasons = items.map((item) => ({ key: item.key, text: item.text, premise: item.premise }));
  const premises = usePremiseNotices({ fields: reasonFields("assumption", reasons), ...usePremiseList(), initialAnswers: initialAnswers(record.premiseNotices, user?.id) });
  const taken = new Set(items.flatMap((item) => (item.premise !== null ? [item.premise] : [])));
  const wasLinked = new Set(record.assumptions.flatMap((item) => (item.premise ? [item.id] : [])));
  // The later of a link and an answer counts, as in the decision form.
  const link = (item: AssumptionDraft, premise: number | null) => {
    if (item.premise !== null) premises.answer(item.premise, null);
    if (premise !== null) premises.answer(premise, null);
    update(item.key, { premise });
  };
  const relied = (item: AssumptionDraft) => premises.noticesFor(reasonId("assumption", item.key)).some((notice) => notice.answer?.answer === "RELIED");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const kept = items.filter((item) => item.text.trim() || item.id);
    if (kept.some((item) => !item.text.trim())) { setProblem("Write each assumption, or remove it."); return; }
    setProblem(null);
    setAssumptions.mutate({
      workspaceId: record.workspaceId, decisionId: record.id, expectedVersion: record.version,
      assumptions: kept.map((item) => ({
        ...(item.id ? { id: item.id } : {}), text: item.text.trim(), note: item.note.trim() || null,
        ...(item.premise === null ? { state: item.state } : {}),
        ...(item.premise !== null || (item.id && wasLinked.has(item.id)) ? { premise: item.premise } : {}),
      })),
      ...(premises.answers.length ? { premiseAnswers: premises.answers.map(({ fieldId, ...answer }) => { void fieldId; return answer; }) } : {}),
    }, { onSuccess: onDone });
  };
  return <form onSubmit={submit} className="mt-4 space-y-3" aria-label="Edit assumptions">
    {items.length ? <ol className="space-y-3">
      {items.map((item, index) => <li key={item.key} className="grid min-w-0 gap-2 rounded-sm border border-border-subtle bg-surface-subtle p-3 sm:grid-cols-[minmax(0,1fr)_8.5rem_auto]">
        <label className="min-w-0"><span className="sr-only">Assumption {index + 1}</span><input id={reasonId("assumption", item.key)} value={item.text} maxLength={300} onChange={(event) => update(item.key, { text: event.target.value })} placeholder="We assume that..." className={`${field} min-h-10`} /></label>
        {item.premise !== null ? <p className="self-center text-xs text-text-secondary">Follows its premise</p> : <label className="min-w-0"><span className="sr-only">State of assumption {index + 1}</span>
          <select value={item.state} onChange={(event) => update(item.key, { state: event.target.value as AssumptionState })} className={select}>
            <option value="HOLDING">Holds</option><option value="FAILED">Failed</option>
          </select>
        </label>}
        <button type="button" onClick={() => { if (item.premise !== null) premises.answer(item.premise, null); setItems((list) => list.filter((other) => other.key !== item.key)); }} aria-label={`Remove assumption ${index + 1}`} className={`${linkAction} justify-self-start !text-danger`}><Trash2 size={14} aria-hidden="true" /><span className="sm:sr-only">Remove</span></button>
        {relied(item) ? null : <label className="min-w-0 sm:col-span-3"><span className="sr-only">Note on assumption {index + 1}</span><input value={item.note} maxLength={500} onChange={(event) => update(item.key, { note: event.target.value })} placeholder="Note (optional)" className={`${field} min-h-10`} /></label>}
        <div className="min-w-0 sm:col-span-3">
          <FieldNotices premises={premises} fieldId={reasonId("assumption", item.key)} />
          {item.premise !== null
            ? <WatchLine watch={premises.watchFor(reasonId("assumption", item.key)) ?? { number: item.premise, entry: null, linked: true }} onLink={(premise) => link(item, premise)} />
            : item.text.trim() ? <LinkPremise of={`assumption ${index + 1}`} taken={taken} note={record.status === "DECIDED" ? LINK_NOTE : undefined} onPick={({ number }) => link(item, number)} /> : null}
        </div>
      </li>)}
    </ol> : <p className="text-sm text-text-secondary">No assumptions. Add what must stay true for this decision to hold.</p>}
    <button type="button" disabled={items.length >= DECISION_ASSUMPTIONS_MAX} onClick={() => { setItems((list) => [...list, { key: `new-${counter}`, text: "", state: "HOLDING", note: "", premise: null }]); setCounter((value) => value + 1); }} className={linkAction}><Plus size={13} aria-hidden="true" />Add assumption{items.length >= DECISION_ASSUMPTIONS_MAX ? " (10 at most)" : ""}</button>
    <PremiseAnnouncer premises={premises} />
    {problem ? <p role="alert" className="text-xs text-danger">{problem}</p> : null}
    <MutationError error={setAssumptions.error} />
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant="primary" disabled={setAssumptions.isPending}>{setAssumptions.isPending ? "Saving..." : "Save assumptions"}</Button>
      <Button variant="ghost" disabled={setAssumptions.isPending} onClick={onDone}>Cancel</Button>
    </div>
  </form>;
}

type Assumption = DecisionRecord["assumptions"][number];

// "30 April 2026" for the day a linked premise stopped being true.
const since = (item: Assumption) => (item.premise?.answer === "NO_LONGER" && item.premise.changedOn ? premiseDay(new Date(item.premise.changedOn).toISOString()) : null);

export function DecisionReasons({ workspaceId, decisionId, record, steward }: {
  workspaceId: string; decisionId: string; record: DecisionRecord; steward: boolean;
}) {
  const editable = steward && record.status !== "SUPERSEDED";
  const premises = usePremiseActions(workspaceId, decisionId);
  const linking = premises.link.isPending || premises.unlink.isPending;
  const linked = new Set(record.assumptions.flatMap((item) => (item.premise ? [item.premise.number] : [])));
  const linkNote = record.status === "DECIDED" ? LINK_NOTE : undefined;
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const base = { workspaceId, decisionId, expectedVersion: record.version };
  const done = () => { setEditing(false); requestAnimationFrame(() => editButton.current?.focus()); };

  const piers = record.assumptions.map((item): Reason => {
    const day = since(item);
    return {
      id: item.id,
      text: item.text,
      state: item.state === "FAILED" ? "GAVE_WAY" : "HOLDS",
      ...(item.premise ? { premise: { number: item.premise.number }, note: day ? `${premiseCode(item.premise.number)}, since ${day}` : premiseCode(item.premise.number) } : {}),
      detail: day || item.note ? <>{day ? <p>Since {day}</p> : null}{item.note ? <p>{item.note}</p> : null}</> : undefined,
      actions: item.premise
        ? <ReasonPremiseLine premise={item.premise} brief pending={linking} onUnlink={editable ? () => premises.unlink.mutate({ ...base, assumptionId: item.id }) : undefined} />
        : editable ? <LinkPremise of={`“${item.text}”`} taken={linked} note={linkNote} disabled={linking} onPick={({ number }) => premises.link.mutate({ ...base, number, assumptionId: item.id })} /> : undefined,
    };
  });

  return <section aria-labelledby="reasons-heading" className="min-w-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <h2 id="reasons-heading" className={recordHeading}>What it rests on</h2>
      {editable && !editing && piers.length ? <button ref={editButton} type="button" onClick={() => setEditing(true)} className={linkAction}>Edit assumptions</button> : null}
    </div>
    {editing && editable ? <AssumptionsEditor record={record} onDone={done} /> : <>
      {piers.length ? <p className="mt-1.5 text-text-secondary">Select a reason to see its note and where it comes from.</p> : null}
      <Arches title={record.question} piers={piers} className={piers.length ? "mt-6" : "mt-2"}
        empty={editable ? <button ref={editButton} type="button" onClick={() => setEditing(true)} className={linkAction}>Add a reason</button> : undefined} />
      {editable ? <div className="mt-3 min-w-0">
        {piers.length < DECISION_ASSUMPTIONS_MAX ? <LinkPremise label="Add one from a public premise" taken={linked} note={linkNote} disabled={linking} onPick={({ number, statement }) => premises.link.mutate({ ...base, number, text: statement })} /> : null}
        <MutationError error={premises.link.error ?? premises.unlink.error} />
      </div> : null}
    </>}
  </section>;
}
