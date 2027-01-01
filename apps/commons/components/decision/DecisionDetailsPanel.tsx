"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { CalendarClock, CircleAlert, CircleCheck, Plus, Trash2, UserRound } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import {
  CONFIDENCE_LABELS,
  DECISION_ASSUMPTIONS_MAX,
  DECISION_CONFIDENCES,
  DECISION_REVERSIBILITIES,
  REVERSIBILITY_LABELS,
  type AssumptionState,
  type DecisionConfidence,
  type DecisionReversibility,
} from "@repo/validators/decision";
import type { AppRouter } from "@/server/api/root";
import { ReasonPremiseLine } from "@/components/premises/record/ReasonPremiseLine";
import { FieldNotices, PremiseAnnouncer } from "@/components/premises/writing/FieldNotices";
import { initialAnswers } from "@/components/premises/writing/initialAnswers";
import { LinkPremise } from "@/components/premises/writing/LinkPremise";
import { WatchLine } from "@/components/premises/writing/ReasonsField";
import { reasonFields, reasonId, usePremiseNotices } from "@/components/premises/writing/usePremiseNotices";
import { DecisionTeamField } from "@/components/teams/DecisionTeamField";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { useDecisionDetailsActions } from "@/hooks/useDecisionDetails";
import { usePremiseActions } from "@/hooks/usePremiseActions";
import { usePremiseList } from "@/hooks/usePremiseList";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceMembers } from "@/hooks/useWorkspaceMembers";
import { isDue, monthsFromNowInput, outcomeReviewLabel, REVISIT_QUICK_PICKS, revisitLabel, storedDayInput, tomorrowInput } from "./decisionDates";
import { decisionError } from "./decisionUI";

type DecisionRecord = inferRouterOutputs<AppRouter>["decision"]["getById"];

// A decision's details below the record (signature depth FRD, F7, FR-19 to
// FR-22, FR-26): owner, confidence, reversibility, revisit and outcome review
// dates, and assumptions. Everyone reads them; stewards (creator, owner or a
// manager) change them on a proposal or a finalized decision. A replaced
// decision keeps them as they were. The server checks the same rules; each
// change is a revision and refreshes other tabs live.

const ASSUMPTION_STATE_LABELS: Record<AssumptionState, string> = { HOLDING: "Holds", FAILED: "Failed" };

const select = "min-h-10 w-full min-w-0 rounded-[9px] border border-control-border bg-surface pl-3 text-sm text-text-primary disabled:opacity-60";
const input = "min-h-10 w-full min-w-0 rounded-[9px] border border-control-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted disabled:opacity-60";
const chip = "min-h-8 rounded-full border border-border-subtle px-2.5 text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";
const quiet = "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50";

function Detail({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div role="group" aria-labelledby={id} className="min-w-0 rounded-[12px] border border-border-subtle bg-surface p-4">
    <h3 id={id} className="text-xs font-medium text-text-muted">{label}</h3>
    <div className="mt-1.5 min-w-0 text-sm text-text-primary">{children}</div>
  </div>;
}

function MutationError({ error }: { error: { data?: { code?: string } | null; message?: string } | null }) {
  if (!error) return null;
  const message = error.data?.code === "BAD_REQUEST" && error.message ? error.message : decisionError(error, "Could not save. Please try again.");
  return <p role="alert" className="mt-2 text-xs text-danger">{message}</p>;
}

// A reason linked to a public premise follows it: no state to set by hand
// (Public Premises FR-30). On a decided decision, linking one that is no longer
// true is "Link only" (FR-31): the decision stands.
const LINK_NOTE = "A premise that is no longer true marks the reason as no longer true. The decision stands.";

type AssumptionDraft = { key: string; id?: string; text: string; state: AssumptionState; note: string; premise: number | null };

function AssumptionsEditor({ record, onDone }: { record: DecisionRecord; onDone: () => void }) {
  const { setAssumptions } = useDecisionDetailsActions(record.workspaceId, record.id);
  const [items, setItems] = useState<AssumptionDraft[]>(() => record.assumptions.map((item) => ({ key: item.id, id: item.id, text: item.text, state: item.state, note: item.note ?? "", premise: item.premise?.number ?? null })));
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
  return <form onSubmit={submit} className="mt-3 space-y-3" aria-label="Edit assumptions">
    {items.length ? <ol className="space-y-3">
      {items.map((item, index) => <li key={item.key} className="grid min-w-0 gap-2 rounded-[10px] border border-border-subtle bg-surface-subtle p-3 md:grid-cols-[minmax(0,1fr)_8.5rem_auto]">
        <label className="min-w-0"><span className="sr-only">Assumption {index + 1}</span><input id={reasonId("assumption", item.key)} value={item.text} maxLength={300} onChange={(event) => update(item.key, { text: event.target.value })} placeholder="We assume that..." className={input} /></label>
        {item.premise !== null ? <p className="self-center text-xs text-text-secondary">Follows its premise</p> : <label className="min-w-0"><span className="sr-only">State of assumption {index + 1}</span>
          <select value={item.state} onChange={(event) => update(item.key, { state: event.target.value as AssumptionState })} className={select}>
            <option value="HOLDING">Holds</option><option value="FAILED">Failed</option>
          </select>
        </label>}
        <button type="button" onClick={() => { if (item.premise !== null) premises.answer(item.premise, null); setItems((list) => list.filter((other) => other.key !== item.key)); }} aria-label={`Remove assumption ${index + 1}`} className={`${quiet} justify-self-start !text-danger`}><Trash2 size={14} aria-hidden="true" /><span className="md:sr-only">Remove</span></button>
        {relied(item) ? null : <label className="min-w-0 md:col-span-3"><span className="sr-only">Note on assumption {index + 1}</span><input value={item.note} maxLength={500} onChange={(event) => update(item.key, { note: event.target.value })} placeholder="Note (optional)" className={input} /></label>}
        <div className="min-w-0 md:col-span-3">
          <FieldNotices premises={premises} fieldId={reasonId("assumption", item.key)} />
          {item.premise !== null
            ? <WatchLine watch={premises.watchFor(reasonId("assumption", item.key)) ?? { number: item.premise, entry: null, linked: true }} onLink={(premise) => link(item, premise)} />
            : item.text.trim() ? <LinkPremise of={`assumption ${index + 1}`} taken={taken} note={record.status === "DECIDED" ? LINK_NOTE : undefined} onPick={({ number }) => link(item, number)} /> : null}
        </div>
      </li>)}
    </ol> : <p className="text-sm text-text-secondary">No assumptions. Add what must stay true for this decision to hold.</p>}
    <button type="button" disabled={items.length >= DECISION_ASSUMPTIONS_MAX} onClick={() => { setItems((list) => [...list, { key: `new-${counter}`, text: "", state: "HOLDING", note: "", premise: null }]); setCounter((value) => value + 1); }} className={quiet}><Plus size={13} aria-hidden="true" />Add assumption{items.length >= DECISION_ASSUMPTIONS_MAX ? " (10 at most)" : ""}</button>
    <PremiseAnnouncer premises={premises} />
    {problem ? <p role="alert" className="text-xs text-danger">{problem}</p> : null}
    <MutationError error={setAssumptions.error} />
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant="primary" disabled={setAssumptions.isPending}>{setAssumptions.isPending ? "Saving..." : "Save assumptions"}</Button>
      <Button variant="ghost" disabled={setAssumptions.isPending} onClick={onDone}>Cancel</Button>
    </div>
  </form>;
}

function DateEditor({ id, label, value, onSave, pending, quickPicks, clearLabel }: {
  id: string; label: string; value: string; onSave: (day: string | null) => void; pending: boolean; quickPicks?: boolean; clearLabel: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  return <div className="mt-3 space-y-2">
    <div className="flex min-w-0 gap-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <input id={id} type="date" min={tomorrowInput()} value={shown} onChange={(event) => setDraft(event.target.value)} className={input} />
      <Button variant="secondary" disabled={pending || !shown || shown === value} onClick={() => { onSave(shown); setDraft(null); }}>Save</Button>
    </div>
    <div className="flex flex-wrap gap-1.5">
      {quickPicks ? REVISIT_QUICK_PICKS.map((months) => <button key={months} type="button" disabled={pending} onClick={() => setDraft(monthsFromNowInput(months))} className={chip}>{months === 12 ? "1 year" : `${months} ${months === 1 ? "month" : "months"}`}</button>) : null}
      {value ? <button type="button" disabled={pending} onClick={() => { onSave(null); setDraft(null); }} className={`${chip} !text-brand-link`}>{clearLabel}</button> : null}
    </div>
  </div>;
}

export function DecisionDetailsPanel({ workspaceId, decisionId, record, steward }: {
  workspaceId: string; decisionId: string; record: DecisionRecord; steward: boolean;
}) {
  const editable = steward && record.status !== "SUPERSEDED";
  const actions = useDecisionDetailsActions(workspaceId, decisionId);
  const premises = usePremiseActions(workspaceId, decisionId);
  const linking = premises.link.isPending || premises.unlink.isPending;
  const linked = new Set(record.assumptions.flatMap((item) => (item.premise ? [item.premise.number] : [])));
  const linkNote = record.status === "DECIDED" ? LINK_NOTE : undefined;
  const members = useWorkspaceMembers(workspaceId, editable);
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  const [editingAssumptions, setEditingAssumptions] = useState(false);
  const base = { workspaceId, decisionId, expectedVersion: record.version };
  const failed = record.assumptions.filter((item) => item.state === "FAILED").length;
  const revisitDue = Boolean(record.revisitAt && record.status !== "SUPERSEDED" && isDue(record.revisitAt));
  const outcomeDue = Boolean(record.outcomeReviewAt && record.status === "DECIDED" && isDue(record.outcomeReviewAt));

  const memberOptions = (members.members.data?.pages.flatMap((page) => page.items) ?? []).map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username }));
  if (record.owner && !memberOptions.some((member) => member.id === record.owner?.id)) memberOptions.unshift({ id: record.owner.id, label: record.owner.label });
  const ownerValue = ownerDraft ?? record.owner?.id ?? "";

  return <section aria-labelledby="decision-details-heading" className="mt-8 border-t border-border-subtle pt-6">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <SectionLabel as="h2" id="decision-details-heading">Details</SectionLabel>
      <p className="text-xs text-text-muted">{editable ? "You can change these as a steward. Each change is a revision." : record.status === "SUPERSEDED" ? "Kept as they were when this decision was replaced." : "Stewards (the creator, the owner and managers) can change these."}</p>
    </div>

    <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Detail id="detail-owner" label="Owner">
        <p className="flex min-w-0 items-center gap-2"><UserRound size={15} aria-hidden="true" className="shrink-0 text-text-muted" /><span className="truncate font-medium">{record.owner?.label ?? "No owner"}</span></p>
        {editable ? <div className="mt-3 flex min-w-0 gap-2">
          <label htmlFor="detail-owner-select" className="sr-only">Choose the owner</label>
          <select id="detail-owner-select" value={ownerValue} onChange={(event) => setOwnerDraft(event.target.value)} disabled={actions.setOwner.isPending} className={select}>
            {!record.owner ? <option value="">Choose a member</option> : null}
            {memberOptions.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
          </select>
          <Button variant="secondary" disabled={actions.setOwner.isPending || !ownerValue || ownerValue === (record.owner?.id ?? "")} onClick={() => actions.setOwner.mutate({ ...base, ownerId: ownerValue }, { onSuccess: () => setOwnerDraft(null) })}>Save</Button>
        </div> : null}
        {editable && members.members.hasNextPage ? <button type="button" onClick={() => void members.members.fetchNextPage()} disabled={members.members.isFetchingNextPage} className={`${quiet} mt-1`}>{members.members.isFetchingNextPage ? "Loading..." : "Show more members"}</button> : null}
        <MutationError error={actions.setOwner.error} />
      </Detail>

      {/* H7 slots (decision details): enterprise rows fill their own component's body. */}
      <DecisionTeamField workspaceId={workspaceId} decisionId={decisionId} version={record.version} teamId={record.teamId} editable={editable} />
      {/* /H7 slots */}

      <Detail id="detail-confidence" label="Confidence">
        {editable ? <>
          <label htmlFor="detail-confidence-select" className="sr-only">Confidence</label>
          <select id="detail-confidence-select" value={record.confidence ?? ""} disabled={actions.setBadges.isPending} onChange={(event) => actions.setBadges.mutate({ ...base, confidence: (event.target.value || null) as DecisionConfidence | null })} className={select}>
            <option value="">Not set</option>
            {DECISION_CONFIDENCES.map((value) => <option key={value} value={value}>{CONFIDENCE_LABELS[value]}</option>)}
          </select>
        </> : <p className="font-medium">{record.confidence ? CONFIDENCE_LABELS[record.confidence] : <span className="font-normal text-text-muted">Not set</span>}</p>}
      </Detail>

      <Detail id="detail-reversibility" label="Reversibility">
        {editable ? <>
          <label htmlFor="detail-reversibility-select" className="sr-only">Reversibility</label>
          <select id="detail-reversibility-select" value={record.reversibility ?? ""} disabled={actions.setBadges.isPending} onChange={(event) => actions.setBadges.mutate({ ...base, reversibility: (event.target.value || null) as DecisionReversibility | null })} className={select}>
            <option value="">Not set</option>
            {DECISION_REVERSIBILITIES.map((value) => <option key={value} value={value}>{REVERSIBILITY_LABELS[value]}</option>)}
          </select>
        </> : <p className="font-medium">{record.reversibility ? REVERSIBILITY_LABELS[record.reversibility] : <span className="font-normal text-text-muted">Not set</span>}</p>}
        <MutationError error={actions.setBadges.error} />
      </Detail>

      <Detail id="detail-revisit" label="Revisit">
        <p className={`flex items-center gap-2 font-medium ${revisitDue ? "text-attention-text" : ""}`}><CalendarClock size={15} aria-hidden="true" className="shrink-0" />{revisitLabel(record.revisitAt)}</p>
        {editable ? <DateEditor id="detail-revisit-date" label="Revisit on" value={storedDayInput(record.revisitAt)} pending={actions.setDates.isPending} quickPicks clearLabel="Clear revisit date" onSave={(day) => actions.setDates.mutate({ ...base, revisitAt: day })} /> : null}
      </Detail>

      <Detail id="detail-outcome-review" label="Outcome review">
        <p className={`flex items-center gap-2 font-medium ${outcomeDue ? "text-attention-text" : ""}`}><CalendarClock size={15} aria-hidden="true" className="shrink-0" />{outcomeReviewLabel(record.outcomeReviewAt, record.status)}</p>
        {editable ? <DateEditor id="detail-outcome-date" label="Outcome review on" value={storedDayInput(record.outcomeReviewAt)} pending={actions.setDates.isPending} clearLabel="Turn off outcome review" onSave={(day) => actions.setDates.mutate({ ...base, outcomeReviewAt: day })} /> : null}
        <MutationError error={actions.setDates.error} />
      </Detail>
    </div>

    <div role="group" aria-labelledby="detail-assumptions" className="mt-3 rounded-[12px] border border-border-subtle bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="detail-assumptions" className="text-xs font-medium text-text-muted">Assumptions · {record.assumptions.length}{failed ? ` · ${failed} failed` : ""}</h3>
        {editable && !editingAssumptions ? <button type="button" onClick={() => setEditingAssumptions(true)} className={quiet}>{record.assumptions.length ? "Edit assumptions" : "Add assumptions"}</button> : null}
      </div>
      {editingAssumptions && editable
        ? <AssumptionsEditor record={record} onDone={() => setEditingAssumptions(false)} />
        : record.assumptions.length ? <ul className="mt-2 divide-y divide-border-subtle">
          {record.assumptions.map((item) => <li key={item.id} className="flex min-w-0 items-start gap-3 py-2.5">
            {item.state === "FAILED" ? <CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" /> : <CircleCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-success" />}
            <div className="min-w-0 flex-1">
              <p className="wrap-anywhere text-sm text-text-primary">{item.text}</p>
              {item.note ? <p className="mt-0.5 wrap-anywhere text-xs text-text-secondary">{item.note}</p> : null}
              {item.premise ? <ReasonPremiseLine premise={item.premise} pending={linking} onUnlink={editable ? () => premises.unlink.mutate({ ...base, assumptionId: item.id }) : undefined} />
                : editable ? <LinkPremise of={`“${item.text}”`} taken={linked} note={linkNote} disabled={linking} onPick={({ number }) => premises.link.mutate({ ...base, number, assumptionId: item.id })} /> : null}
            </div>
            <span className={`shrink-0 text-xs font-medium ${item.state === "FAILED" ? "text-danger" : "text-text-secondary"}`}>{item.premise ? (item.state === "FAILED" ? "No longer true" : "Still true") : ASSUMPTION_STATE_LABELS[item.state]}</span>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-text-secondary">No assumptions recorded.</p>}
      {editable && !editingAssumptions ? <>
        {record.assumptions.length < DECISION_ASSUMPTIONS_MAX ? <LinkPremise label="Add one from a public premise" taken={linked} note={linkNote} disabled={linking} onPick={({ number, statement }) => premises.link.mutate({ ...base, number, text: statement })} /> : null}
        <MutationError error={premises.link.error ?? premises.unlink.error} />
      </> : null}
    </div>
  </section>;
}
