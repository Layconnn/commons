"use client";

import { ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { DECISION_LINK_LABELS, DECISION_LINK_TYPES, type DecisionLinkType } from "@repo/validators/decision-link";
import type { CheckVerdictView, DecisionChecksView } from "@repo/validators/intelligence";
import { ErrorState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { useAuth } from "@/hooks/useAuth";
import { useDecisionDetail } from "@/hooks/useDecision";
import { useLinkActions } from "@/hooks/useDecisionLinks";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { AI_COPY, checkedLabel, VERDICT_LABELS } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";

import { candidateMeta, VerdictReason } from "./CheckDialog";
import { decisionName, SimilarDecisionList } from "./SimilarDecisions";

// The record's Checks panel (H6 FRD, F8, FR-40, FR-42): "Checked against 12
// decisions · 2 Jan" and each possible duplicate, contradiction or related
// decision with the reason and its citations, Link and Dismiss; "Not
// checked" or "Checked before the last edit" with Check again. Dismissed
// verdicts are hidden for everyone behind "1 dismissed". Anyone who can edit
// the decision (its creator, owner or a manager) can link, dismiss and check
// again; the server checks the same. Without AI it shows Similar decisions
// only, and nothing is labelled a contradiction. Its section id is "checks"
// (the DECISION_CONFLICT notification links to #checks).
// Live: decision.checked (w, x) and every decision change refetch
// decisionCheck.list, which reads stored results and never calls the model.

const shortDate = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(value));

const TONE: Record<CheckVerdictView["verdict"], "attention" | "neutral"> = { CONTRADICTS: "attention", DUPLICATE: "attention", RELATED: "neutral", UNRELATED: "neutral" };

export function checkSummary(view: Pick<DecisionChecksView, "checkedAt" | "checkedVersion" | "currentVersion" | "candidates">): { text: string; stale: boolean; checked: boolean } {
  if (!view.checkedAt || view.checkedVersion === null) return { text: AI_COPY.notChecked, stale: false, checked: false };
  if (view.checkedVersion !== view.currentVersion) return { text: AI_COPY.checkedBeforeEdit, stale: true, checked: true };
  return { text: `${checkedLabel(view.candidates)} · ${shortDate(view.checkedAt)}`, stale: false, checked: true };
}

function LinkControl({ workspaceId, decisionId, candidateId, question }: { workspaceId: string; decisionId: string; candidateId: string; question: string }) {
  const { add } = useLinkActions(workspaceId);
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<DecisionLinkType>("CONFLICTS_WITH");
  const [done, setDone] = useState(false);
  if (done) return <span role="status" className="text-xs font-medium text-success">Linked as {DECISION_LINK_LABELS[type].from.toLowerCase()}</span>;
  if (!open) return <Button size="sm" variant="secondary" onClick={() => { add.reset(); setOpen(true); }} aria-label={`Link to ${question}`}>Link</Button>;
  const selectId = `check-link-${candidateId}`;
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <label htmlFor={selectId} className="sr-only">Link type</label>
    <select id={selectId} value={type} onChange={(event) => setType(event.target.value as DecisionLinkType)} className="min-h-8 rounded-sm border border-control-border bg-surface pl-2.5 text-xs text-text-primary">
      {DECISION_LINK_TYPES.map((value) => <option key={value} value={value}>{DECISION_LINK_LABELS[value].from}</option>)}
    </select>
    <Button size="sm" variant="primary" disabled={add.isPending} onClick={() => void add.mutateAsync({ workspaceId, fromId: decisionId, toId: candidateId, type }).then(() => setDone(true), () => undefined)}>{add.isPending ? "Linking..." : "Add link"}</Button>
    <Button size="sm" variant="ghost" disabled={add.isPending} onClick={() => setOpen(false)}>Cancel</Button>
    {add.error ? <p role="alert" className="m-0 basis-full text-xs text-danger">{add.error.message || "Could not link these decisions."}</p> : null}
  </div>;
}

function VerdictRow({ item, workspaceId, decisionId, steward, onDismiss, dismissing }: {
  item: CheckVerdictView;
  workspaceId: string;
  decisionId: string;
  steward: boolean;
  onDismiss: (checkId: string) => void;
  dismissing: boolean;
}) {
  const cites = item.cites.map((n) => (n === 1
    ? { n, label: "This decision", href: `#checks` }
    : { n, label: decisionName(item.candidate), href: item.candidate.href }));
  return <li className="canopy-row border-t border-border-subtle px-4 py-3.5 first:border-t-0">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <StatusPill tone={TONE[item.verdict]}>{VERDICT_LABELS[item.verdict]}</StatusPill>
      <DecisionStatus status={item.candidate.status} />
      {item.acknowledged ? <span className="text-xs text-text-muted">Proposed anyway</span> : null}
      {item.dismissed ? <span className="text-xs text-text-muted">Dismissed</span> : null}
    </div>
    <a href={item.candidate.href} target="_blank" rel="noreferrer" className="group mt-2 inline-flex min-h-6 min-w-0 max-w-full items-center gap-1.5 text-sm font-medium text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
      <span className="min-w-0 wrap-anywhere">{decisionName(item.candidate)}</span>
      <ExternalLink size={13} aria-hidden="true" className="shrink-0 text-text-muted" /><span className="sr-only"> (opens in a new tab)</span>
    </a>
    <p className="m-0 mt-0.5 text-xs text-text-muted">{candidateMeta(item.candidate)}</p>
    <VerdictReason reason={item.reason}>
      {cites.length ? <span className="ml-1 inline-flex flex-wrap gap-1 align-baseline">{cites.map((cite) => <a key={cite.n} href={cite.href} {...(cite.n === 1 ? {} : { target: "_blank", rel: "noreferrer" })} aria-label={`Source ${cite.n}: ${cite.label}`} className="inline-grid min-h-6 min-w-6 place-items-center rounded-md border border-border-subtle bg-surface px-1 text-xs text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">{cite.n}</a>)}</span> : null}
    </VerdictReason>
    {steward && item.id && !item.dismissed ? <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <LinkControl workspaceId={workspaceId} decisionId={decisionId} candidateId={item.candidate.id} question={item.candidate.question} />
      <Button size="sm" variant="ghost" disabled={dismissing} onClick={() => onDismiss(item.id!)} aria-label={`Dismiss the check against ${item.candidate.question}`}>Dismiss</Button>
    </div> : null}
  </li>;
}

export function DecisionChecks({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const checks = trpc.decisionCheck.list.useQuery({ workspaceId, decisionId }, { enabled: Boolean(workspaceId && decisionId), retry: false });
  const workspace = useWorkspaceDetail(workspaceId);
  const decision = useDecisionDetail(workspaceId, decisionId);
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const refresh = (data: DecisionChecksView) => utils.decisionCheck.list.setData({ workspaceId, decisionId }, data);
  const checkAgain = trpc.decisionCheck.checkDecision.useMutation({ onSuccess: refresh });
  const dismiss = trpc.decisionCheck.dismiss.useMutation({ onSuccess: refresh });
  const [showDismissed, setShowDismissed] = useState(false);

  // Until this row's server is on the server, and for members without access, stay out of the way.
  if (checks.error && !checks.data) {
    if (["SERVICE_UNAVAILABLE", "NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED"].includes(checks.error.data?.code ?? "")) return null;
    return <section id="checks" aria-labelledby="checks-heading" className="min-w-0 scroll-mt-24">
      <h2 id="checks-heading" className={recordHeading}>Checks</h2>
      <div className="mt-3"><ErrorState title="Could not load checks" onRetry={() => void checks.refetch()} retrying={checks.isFetching} /></div>
    </section>;
  }
  if (!checks.data) return null;
  const view = checks.data;
  const role = workspace.data?.viewerRole;
  const record = decision.data;
  const steward = Boolean(user && record && (role === "ADMIN" || role === "OWNER" || record.createdById === user.id || record.ownerId === user.id));

  // FR-42: without AI, only Similar decisions (and nothing when there are none).
  if (!view.aiReady) {
    if (!view.similar.length) return null;
    return <section id="checks" aria-labelledby="checks-heading" className="min-w-0 scroll-mt-24">
      <h2 id="checks-heading" className={recordHeading}>Similar decisions</h2>
      <SimilarDecisionList items={view.similar} labelledBy="checks-heading" />
    </section>;
  }

  const summary = checkSummary(view);
  const shown = view.verdicts.filter((item) => showDismissed || !item.dismissed);
  const canCheckAgain = steward && (!summary.checked || summary.stale);
  return <section id="checks" aria-labelledby="checks-heading" className="min-w-0 scroll-mt-24">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h2 id="checks-heading" className={recordHeading}>Checks</h2>
      {canCheckAgain ? <Button size="sm" variant="secondary" icon={<RefreshCw size={13} aria-hidden="true" className={checkAgain.isPending ? "animate-spin motion-reduce:animate-none" : ""} />} disabled={checkAgain.isPending} onClick={() => { checkAgain.reset(); checkAgain.mutate({ workspaceId, decisionId }); }}>
        {checkAgain.isPending ? "Checking..." : "Check again"}
      </Button> : null}
    </div>
    <div className="mt-3 overflow-hidden rounded-sm border border-border-subtle bg-surface">
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-b border-border-subtle bg-surface-subtle px-4 py-2.5 text-xs text-text-secondary">
        <ShieldCheck size={15} aria-hidden="true" className={summary.checked && !summary.stale ? "text-brand-link" : "text-text-muted"} />
        <span data-testid="checks-summary">{summary.text}</span>
        {view.dismissed ? <button type="button" onClick={() => setShowDismissed((value) => !value)} aria-expanded={showDismissed} className="ml-auto min-h-6 rounded-md px-1.5 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
          {showDismissed ? "Hide dismissed" : `${view.dismissed} dismissed`}
        </button> : null}
      </p>
      {checkAgain.error ? <p role="alert" className="m-0 border-b border-border-subtle px-4 py-2.5 text-sm text-danger">{checkAgain.error.message || "Could not check this decision. Try again."}</p> : null}
      {dismiss.error ? <p role="alert" className="m-0 border-b border-border-subtle px-4 py-2.5 text-sm text-danger">{dismiss.error.message || "Could not dismiss that check."}</p> : null}
      {shown.length ? <ul aria-label="Check results" className="m-0 list-none p-0">
        {shown.map((item) => <VerdictRow key={item.id ?? item.candidate.id} item={item} workspaceId={workspaceId} decisionId={decisionId} steward={steward} dismissing={dismiss.isPending} onDismiss={(checkId) => dismiss.mutate({ workspaceId, checkId })} />)}
      </ul> : summary.checked ? <p className="m-0 px-4 py-3.5 text-sm text-text-secondary">No possible duplicates or contradictions found.</p> : null}
      {!summary.checked && view.similar.length ? <div className="border-t border-border-subtle px-4 py-3">
        <p id="checks-similar-heading" className="type-canopy-label m-0 text-xs">Similar decisions</p>
        <SimilarDecisionList items={view.similar} labelledBy="checks-similar-heading" />
      </div> : null}
    </div>
    {shown.length ? <p className="m-0 mt-2 text-xs text-text-muted">AI check. Open both decisions before acting on it.</p> : null}
  </section>;
}
