"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { CalendarClock } from "lucide-react";
import { useState, type ReactNode } from "react";

import {
  CONFIDENCE_LABELS,
  DECISION_CONFIDENCES,
  DECISION_REVERSIBILITIES,
  REVERSIBILITY_LABELS,
  type DecisionConfidence,
  type DecisionReversibility,
} from "@repo/validators/decision";
import type { AppRouter } from "@/server/api/root";
import { DecisionTeamField } from "@/components/teams/DecisionTeamField";
import { Button } from "@/components/ui/Button";
import { useDecisionDetailsActions } from "@/hooks/useDecisionDetails";
import { useWorkspaceMembers } from "@/hooks/useWorkspaceMembers";
import { isDue, monthsFromNowInput, outcomeReviewLabel, REVISIT_QUICK_PICKS, revisitLabel, storedDayInput, tomorrowInput } from "./decisionDates";
import { decisionError } from "./decisionUI";
import { field, linkAction, select, sideHeading } from "./recordStyles";

type DecisionRecord = inferRouterOutputs<AppRouter>["decision"]["getById"];

// A decision's details beside the record (signature depth FRD, F7, FR-19 to
// FR-21, FR-26): owner, confidence, reversibility, revisit and outcome review
// dates. Its assumptions are the bridge (DecisionReasons). Everyone reads them;
// stewards (creator, owner or a manager) change them on a proposal or a
// finalized decision. A replaced decision keeps them as they were. The server
// checks the same rules; each change is a revision and refreshes other tabs live.

const chip = "min-h-8 rounded-sm border border-border px-2.5 text-xs text-text-secondary hover:bg-surface-hover hover:text-text-primary disabled:opacity-50 pointer-coarse:min-h-11";

function Detail({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div role="group" aria-labelledby={id} className="min-w-0 py-3">
    <h3 id={id} className="text-xs text-text-secondary">{label}</h3>
    <div className="mt-1 min-w-0 text-sm text-text-primary">{children}</div>
  </div>;
}

export function MutationError({ error }: { error: { data?: { code?: string } | null; message?: string } | null }) {
  if (!error) return null;
  const message = error.data?.code === "BAD_REQUEST" && error.message ? error.message : decisionError(error, "Could not save. Please try again.");
  return <p role="alert" className="mt-2 text-xs text-danger">{message}</p>;
}

function DateEditor({ id, label, value, onSave, pending, quickPicks, clearLabel }: {
  id: string; label: string; value: string; onSave: (day: string | null) => void; pending: boolean; quickPicks?: boolean; clearLabel: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  return <details className="mt-0.5">
    <summary className={`${linkAction} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{value ? "Change" : "Set"}<span className="sr-only"> {label.toLowerCase()} date</span></summary>
    <div className="mt-2 flex min-w-0 gap-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <input id={id} type="date" min={tomorrowInput()} value={shown} onChange={(event) => setDraft(event.target.value)} className={field} />
      <Button variant="secondary" disabled={pending || !shown || shown === value} onClick={() => { onSave(shown); setDraft(null); }}>Save</Button>
    </div>
    <div className="mt-2 flex flex-wrap gap-1.5">
      {quickPicks ? REVISIT_QUICK_PICKS.map((months) => <button key={months} type="button" disabled={pending} onClick={() => setDraft(monthsFromNowInput(months))} className={chip}>{months === 12 ? "1 year" : `${months} ${months === 1 ? "month" : "months"}`}</button>) : null}
      {value ? <button type="button" disabled={pending} onClick={() => { onSave(null); setDraft(null); }} className={`${chip} !text-brand-link`}>{clearLabel}</button> : null}
    </div>
  </details>;
}

export function DecisionDetailsPanel({ workspaceId, decisionId, record, steward }: {
  workspaceId: string; decisionId: string; record: DecisionRecord; steward: boolean;
}) {
  const editable = steward && record.status !== "SUPERSEDED";
  const actions = useDecisionDetailsActions(workspaceId, decisionId);
  const members = useWorkspaceMembers(workspaceId, editable);
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  const base = { workspaceId, decisionId, expectedVersion: record.version };
  const revisitDue = Boolean(record.revisitAt && record.status !== "SUPERSEDED" && isDue(record.revisitAt));
  const outcomeDue = Boolean(record.outcomeReviewAt && record.status === "DECIDED" && isDue(record.outcomeReviewAt));

  const memberOptions = (members.members.data?.pages.flatMap((page) => page.items) ?? []).map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username }));
  if (record.owner && !memberOptions.some((member) => member.id === record.owner?.id)) memberOptions.unshift({ id: record.owner.id, label: record.owner.label });
  const ownerValue = ownerDraft ?? record.owner?.id ?? "";

  return <section aria-labelledby="decision-details-heading" className="min-w-0">
    <h2 id="decision-details-heading" className={sideHeading}>Details</h2>
    <p className="mt-1 text-xs text-text-secondary">{editable ? "You can change these as a steward. Each change is a revision." : record.status === "SUPERSEDED" ? "Kept as they were when this decision was replaced." : "Stewards (the creator, the owner and managers) can change these."}</p>

    <div className="mt-3 min-w-0 divide-y divide-border border-y border-border">
      <Detail id="detail-owner" label="Owner">
        <p className="wrap-anywhere font-semibold">{record.owner?.label ?? "No owner"}</p>
        {editable ? <div className="mt-2 flex min-w-0 gap-2">
          <label htmlFor="detail-owner-select" className="sr-only">Choose the owner</label>
          <select id="detail-owner-select" value={ownerValue} onChange={(event) => setOwnerDraft(event.target.value)} disabled={actions.setOwner.isPending} className={select}>
            {!record.owner ? <option value="">Choose a member</option> : null}
            {memberOptions.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
          </select>
          <Button variant="secondary" disabled={actions.setOwner.isPending || !ownerValue || ownerValue === (record.owner?.id ?? "")} onClick={() => actions.setOwner.mutate({ ...base, ownerId: ownerValue }, { onSuccess: () => setOwnerDraft(null) })}>Save</Button>
        </div> : null}
        {editable && members.members.hasNextPage ? <button type="button" onClick={() => void members.members.fetchNextPage()} disabled={members.members.isFetchingNextPage} className={`${linkAction} mt-1`}>{members.members.isFetchingNextPage ? "Loading..." : "Show more members"}</button> : null}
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
        </> : <p className="font-semibold">{record.confidence ? CONFIDENCE_LABELS[record.confidence] : <span className="font-normal text-text-muted">Not set</span>}</p>}
      </Detail>

      <Detail id="detail-reversibility" label="Reversibility">
        {editable ? <>
          <label htmlFor="detail-reversibility-select" className="sr-only">Reversibility</label>
          <select id="detail-reversibility-select" value={record.reversibility ?? ""} disabled={actions.setBadges.isPending} onChange={(event) => actions.setBadges.mutate({ ...base, reversibility: (event.target.value || null) as DecisionReversibility | null })} className={select}>
            <option value="">Not set</option>
            {DECISION_REVERSIBILITIES.map((value) => <option key={value} value={value}>{REVERSIBILITY_LABELS[value]}</option>)}
          </select>
        </> : <p className="font-semibold">{record.reversibility ? REVERSIBILITY_LABELS[record.reversibility] : <span className="font-normal text-text-muted">Not set</span>}</p>}
        <MutationError error={actions.setBadges.error} />
      </Detail>

      <Detail id="detail-revisit" label="Revisit">
        <p className={`flex items-center gap-2 font-semibold ${revisitDue ? "text-attention-text" : ""}`}><CalendarClock size={15} aria-hidden="true" className="shrink-0" />{revisitLabel(record.revisitAt)}</p>
        {editable ? <DateEditor id="detail-revisit-date" label="Revisit on" value={storedDayInput(record.revisitAt)} pending={actions.setDates.isPending} quickPicks clearLabel="Clear revisit date" onSave={(day) => actions.setDates.mutate({ ...base, revisitAt: day })} /> : null}
      </Detail>

      <Detail id="detail-outcome-review" label="Outcome review">
        <p className={`flex items-center gap-2 font-semibold ${outcomeDue ? "text-attention-text" : ""}`}><CalendarClock size={15} aria-hidden="true" className="shrink-0" />{outcomeReviewLabel(record.outcomeReviewAt, record.status)}</p>
        {editable ? <DateEditor id="detail-outcome-date" label="Outcome review on" value={storedDayInput(record.outcomeReviewAt)} pending={actions.setDates.isPending} clearLabel="Turn off outcome review" onSave={(day) => actions.setDates.mutate({ ...base, outcomeReviewAt: day })} /> : null}
        <MutationError error={actions.setDates.error} />
      </Detail>
    </div>
  </section>;
}
