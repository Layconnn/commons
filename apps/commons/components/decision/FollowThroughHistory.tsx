"use client";

import { AlertTriangle, CalendarClock, ClipboardCheck } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";

import type { OutcomeNextStep, RevisitChoice } from "@repo/validators/follow-through";
import { DecisionDate } from "./decisionUI";
import { OutcomeResultPill, OutcomeReview } from "./OutcomeReview";
import { RevisitDialog, type FollowThroughDecision } from "./RevisitDialog";
import { SupersedeDecisionDialog } from "./SupersedeDecisionDialog";
import { ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { useAuth } from "@/hooks/useAuth";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useFollowThroughHistory } from "@/hooks/useFollowThrough";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { formatDay, isDue } from "@/lib/follow-through-dates";

// "An assumption failed" (FRD, F8, FR-25): shown on the record until a later
// revisit marks it holding or the decision is superseded.
// A reason that someone relied on anyway, or whose premise has its own notice
// on the record, is not said twice (Public Premises FR-62, FR-68).
export function FailedAssumptionWarning({ record }: { record: Pick<FollowThroughDecision, "status" | "assumptions"> & { premiseNotices?: readonly { premise: { number: number } }[] } }) {
  const noticed = new Set((record.premiseNotices ?? []).map((notice) => notice.premise.number));
  const failed = record.assumptions.filter((item) => item.state === "FAILED" && !item.acknowledgedAt && !(item.premise && noticed.has(item.premise.number)));
  if (!failed.length || record.status === "SUPERSEDED") return null;
  return <section aria-labelledby="failed-assumption-heading" className="mt-7 rounded-2xl border border-attention/45 bg-attention-soft/50 px-4 py-3.5 sm:px-5">
    <h2 id="failed-assumption-heading" className="flex items-center gap-2 text-sm font-semibold text-attention-text">
      <AlertTriangle size={16} aria-hidden="true" />{failed.length === 1 ? "An assumption failed" : `${failed.length} assumptions failed`}
    </h2>
    <ul className="mt-2 flex flex-col gap-1.5 text-sm leading-6 text-text-primary">{failed.map((item) => <li key={item.id} className="wrap-anywhere">
      {item.text}{item.note ? <span className="text-text-secondary"> · {item.note}</span> : null}
    </li>)}</ul>
  </section>;
}

const CHOICE_TEXT: Record<RevisitChoice, string> = {
  KEEP_NEXT: "Kept, next revisit planned",
  KEEP_DONE: "Kept, no further revisit",
  SUPERSEDE: "To be superseded",
};

const NEXT_STEP_TEXT: Record<OutcomeNextStep, string> = {
  KEEP: "Keep the decision",
  REVISIT: "Revisit it",
  SUPERSEDE: "Supersede it",
};

function DateLine({ icon, label, value, due, dueLabel }: { icon: ReactNode; label: string; value: Date | string | null; due: boolean; dueLabel: string }) {
  if (!value) return null;
  return <p className={`flex flex-wrap items-center gap-2 text-sm ${due ? "font-medium text-attention-text" : "text-text-secondary"}`}>
    <span aria-hidden="true" className="text-text-muted">{icon}</span>
    {due ? `${dueLabel} ${formatDay(value)}` : `${label} ${formatDay(value)}`}
    {due ? <StatusPill tone="attention">Due</StatusPill> : null}
  </p>;
}

// Revisits and outcome reviews on the record (FRD, F8, F9; FR-24, FR-28):
// what is planned, the owner's or a manager's actions, the latest outcome
// and every earlier one. Live: the history is in the decision rule.
export function FollowThroughHistory({ workspaceId, decisionId, record }: {
  workspaceId: string;
  decisionId: string;
  record: FollowThroughDecision;
}) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId);
  const history = useFollowThroughHistory(workspaceId, decisionId);
  const [open, setOpen] = useState<"revisit" | "outcome" | "supersede" | null>(null);
  const revisitButton = useRef<HTMLButtonElement>(null);
  const outcomeButton = useRef<HTMLButtonElement>(null);
  const capabilities = useCapabilities(workspaceId);
  const role = workspace.data?.viewerRole;
  const manager = role === "OWNER" || role === "ADMIN";
  // The owner or a manager records them (FRD, Permissions); the server checks too.
  const canRecord = Boolean(user && workspace.data && (manager || record.ownerId === user.id)) && record.status !== "SUPERSEDED";
  // Replacing takes the finalize permission, by role or grant (H7 FR-17).
  const canSupersede = capabilities.can("FINALIZE_DECISION", { teamId: record.teamId }) && record.status === "DECIDED";
  const revisits = history.data?.revisits ?? [];
  const outcomes = history.data?.outcomes ?? [];
  const latest = outcomes[0];
  const entries = [
    ...revisits.map((item) => ({ kind: "revisit" as const, at: new Date(item.createdAt).getTime(), item })),
    ...outcomes.map((item) => ({ kind: "outcome" as const, at: new Date(item.createdAt).getTime(), item })),
  ].sort((a, b) => b.at - a.at);
  const revisitDue = isDue(record.revisitAt) && record.status !== "SUPERSEDED";
  const outcomeDue = isDue(record.outcomeReviewAt) && record.status === "DECIDED";
  const planned = (record.revisitAt && record.status !== "SUPERSEDED") || (record.outcomeReviewAt && record.status === "DECIDED");
  if (!canRecord && !planned && !entries.length && !history.error) return null;

  const close = (button: RefObject<HTMLButtonElement | null>) => { setOpen(null); requestAnimationFrame(() => button.current?.focus()); };

  return <section aria-labelledby="follow-through-heading" className="mt-8 border-t border-border-subtle pt-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="follow-through-heading" className="type-canopy-label m-0">Follow-through</h2>
        <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">Revisits check the assumptions behind the decision; outcome reviews record how it turned out.{record.owner ? ` ${record.owner.label} owns this decision.` : " This decision has no owner, so nobody is reminded."}</p>
      </div>
      {canRecord ? <div className="flex flex-wrap gap-2">
        <Button ref={revisitButton} variant={revisitDue ? "primary" : "secondary"} icon={<CalendarClock size={15} aria-hidden="true" />} onClick={() => { setOpen("revisit"); }}>Revisit</Button>
        {record.status === "DECIDED" ? <Button ref={outcomeButton} variant={outcomeDue ? "primary" : "secondary"} icon={<ClipboardCheck size={15} aria-hidden="true" />} onClick={() => setOpen("outcome")}>Review outcome</Button> : null}
      </div> : null}
    </div>

    {planned ? <div className="mt-4 flex flex-col gap-1.5">
      {record.status !== "SUPERSEDED" ? <DateLine icon={<CalendarClock size={15} />} label="Revisit on" dueLabel="Revisit overdue since" value={record.revisitAt} due={revisitDue} /> : null}
      {record.status === "DECIDED" ? <DateLine icon={<ClipboardCheck size={15} />} label="Outcome review on" dueLabel="Outcome review due since" value={record.outcomeReviewAt} due={outcomeDue} /> : null}
    </div> : null}

    {latest ? <article aria-labelledby="latest-outcome-heading" className="mt-4 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="latest-outcome-heading" className="text-sm font-semibold text-text-primary">Latest outcome</h3>
        <OutcomeResultPill result={latest.result} />
      </div>
      {latest.learning ? <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-[0.9375rem] leading-relaxed text-text-primary">{latest.learning}</p> : null}
      <p className="mt-2 text-xs text-text-muted">{latest.actorLabel} · <DecisionDate value={latest.createdAt} /> · Next step: {NEXT_STEP_TEXT[latest.nextStep]}{latest.nextAt ? ` (${formatDay(latest.nextAt)})` : ""}</p>
    </article> : null}

    {history.error ? <div className="mt-4"><ErrorState title="Could not load the follow-through history" onRetry={() => void history.refetch()} retrying={history.isFetching} /></div> : null}
    {entries.length ? <ol aria-label="Follow-through history" className="ml-1 mt-5 flex flex-col gap-4 border-l border-border-subtle pl-4">{entries.map((entry) => <li key={`${entry.kind}:${entry.item.id}`} className="relative min-w-0">
      <span aria-hidden="true" className="absolute -left-[20.5px] top-1.5 size-[7px] rounded-full bg-border ring-[3px] ring-canvas" />
      {entry.kind === "revisit" ? <>
        <h3 className="text-sm font-medium text-text-primary">Revisited · {CHOICE_TEXT[entry.item.choice]}{entry.item.nextAt ? ` for ${formatDay(entry.item.nextAt)}` : ""}</h3>
        <p className="mt-1 text-xs text-text-muted">{entry.item.actorLabel} · <DecisionDate value={entry.item.createdAt} />{entry.item.dueAt ? ` · was due ${formatDay(entry.item.dueAt)}` : ""}</p>
        {entry.item.assumptions.length ? <ul className="mt-2 flex flex-col gap-1 text-sm text-text-secondary">{entry.item.assumptions.map((assumption) => <li key={assumption.id} className="wrap-anywhere">
          <span className={assumption.state === "FAILED" ? "font-medium text-attention-text" : "font-medium text-text-primary"}>{assumption.state === "FAILED" ? "Failed" : "Holds"}:</span> {assumption.text}{assumption.note ? ` · ${assumption.note}` : ""}
        </li>)}</ul> : null}
      </> : <>
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">Outcome reviewed <OutcomeResultPill result={entry.item.result} /></h3>
        <p className="mt-1 text-xs text-text-muted">{entry.item.actorLabel} · <DecisionDate value={entry.item.createdAt} /> · Next step: {NEXT_STEP_TEXT[entry.item.nextStep]}{entry.item.nextAt ? ` (${formatDay(entry.item.nextAt)})` : ""}</p>
        {entry.item.learning && entry.item !== latest ? <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm text-text-secondary">{entry.item.learning}</p> : null}
      </>}
    </li>)}</ol> : null}
    {!entries.length && !history.isLoading && !history.error && canRecord ? <p className="mt-4 text-sm text-text-muted">No revisits or outcome reviews yet.</p> : null}

    {open === "revisit" && canRecord ? <RevisitDialog workspaceId={workspaceId} decision={record} canSupersede={canSupersede} onClose={() => close(revisitButton)} onSupersede={() => setOpen("supersede")} /> : null}
    {open === "outcome" && canRecord && record.status === "DECIDED" ? <OutcomeReview workspaceId={workspaceId} decision={record} canSupersede={canSupersede} onClose={() => close(outcomeButton)} onSupersede={() => setOpen("supersede")} /> : null}
    {open === "supersede" && canSupersede ? <SupersedeDecisionDialog workspaceId={workspaceId} oldDecision={{ id: record.id, question: record.question, version: record.version }} onClose={() => close(revisitButton)} /> : null}
  </section>;
}
