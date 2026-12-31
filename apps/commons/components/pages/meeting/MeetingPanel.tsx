"use client";

import { CheckCircle2, ClipboardList, Gavel, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import type { DecisionLine, MeetingItems } from "@repo/validators/meeting";
import type { PageMeta } from "@repo/validators/page";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { SidePanelFrame } from "@/components/pages/SidePanel";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { EMPTY_COPY, privateProposeWarning } from "@/lib/pages/labels";
import { ConvertToTask } from "@/components/work/delivery/ConvertToTask";

import { ActionItemRow } from "./ActionItemRow";
import { meetingError, useMeetingActions, useMeetingItems } from "./useMeeting";

// "From these notes" (knowledge FRD, F14; FR-65 to FR-68): decision lines to
// propose, one at a time or all at once (each line once, even when pressed
// twice), optionally asking the attendees to review; and action items with
// their owner, due date, done state and "Follow-up for" a decision from this
// page. Docked on the right at 1280 px and wider, a bottom sheet below
// (SidePanelFrame). Live: page.content refreshes it for every reader (a new
// line, a tick, a proposal and its embed); decision kinds refresh statuses.
export type MeetingPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

export function MeetingPanel({ page, open, onClose }: MeetingPanelProps) {
  if (!open) return null;
  return <SidePanelFrame title="From these notes" onClose={onClose}>
    <MeetingBody page={page} />
  </SidePanelFrame>;
}

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function MeetingBody({ page }: { page: PageMeta }) {
  const items = useMeetingItems(page.id);
  if (items.isLoading) return <LoadingState label="Reading these notes…" />;
  if (items.error && !items.data) {
    return <ErrorState title="Could not read these notes" description={meetingError(items.error, "Please try again in a moment.") ?? undefined} onRetry={() => void items.refetch()} retrying={items.isFetching} />;
  }
  const data = items.data;
  if (!data) return null;
  if (!data.decisionLines.length && !data.actionItems.length) {
    return <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
      <ClipboardList size={20} aria-hidden="true" className="text-text-muted" />
      <p className="m-0 text-sm text-text-secondary">{EMPTY_COPY.meeting}</p>
    </div>;
  }
  return <div className="flex min-w-0 flex-col gap-6">
    {data.decisionLines.length ? <DecisionLines page={page} data={data} /> : null}
    {data.actionItems.length ? <ActionItems page={page} data={data} /> : null}
  </div>;
}

function DecisionLines({ page, data }: { page: PageMeta; data: MeetingItems }) {
  const { propose } = useMeetingActions(page.id);
  const workspace = useWorkspaceDetail(page.workspaceId, page.access === "PRIVATE");
  const [askReview, setAskReview] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<string[]>([]);
  const headingId = useId();
  const reviewId = useId();
  const open = data.decisionLines.filter((line) => !line.proposedDecisionId);
  const attendees = data.attendees;
  const error = meetingError(propose.error, "Those lines could not be proposed. Please try again.");
  const proposingAll = propose.isPending && pending.length > 1;

  const run = (blockIds: string[]) => {
    setNotice("");
    setPending(blockIds);
    propose.mutate(
      { pageId: page.id, blockIds, reviewerIds: askReview ? attendees.map((attendee) => attendee.id) : [], idempotencyKey: newKey() },
      {
        onSuccess: (result) => {
          const made = result.created.length;
          setNotice(made ? `Proposed ${plural(made, "decision", "decisions")}.` : "Already proposed.");
        },
        onSettled: () => setPending([]),
      },
    );
  };

  return <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
    <div className="flex min-h-8 items-center justify-between gap-2">
      <SectionLabel as="h3" id={headingId}>Decisions · {data.decisionLines.length}</SectionLabel>
      {open.length > 1 ? <Button size="sm" variant="primary" disabled={propose.isPending} onClick={() => run(open.map((line) => line.blockId))}
        icon={proposingAll ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : undefined}>
        {proposingAll ? "Proposing…" : `Propose all (${open.length})`}
      </Button> : null}
    </div>
    {page.access === "PRIVATE" && open.length ? <p className="m-0 rounded-lg border-l-2 border-attention bg-surface-subtle px-3 py-2 text-xs leading-5 text-text-secondary">
      {privateProposeWarning(workspace.data?.name ?? "this workspace")}
    </p> : null}
    <ul aria-label="Decision lines" className="m-0 flex list-none flex-col gap-2 p-0">
      {data.decisionLines.map((line) => <li key={line.blockId}>
        <LineRow line={line} workspaceId={page.workspaceId} busy={propose.isPending} pending={propose.isPending && pending.length === 1 && pending[0] === line.blockId} onPropose={() => run([line.blockId])} />
      </li>)}
    </ul>
    {open.length ? <div className="flex flex-col gap-1">
      <label htmlFor={reviewId} className="flex min-h-6 items-start gap-2 text-sm text-text-primary">
        <input id={reviewId} type="checkbox" checked={askReview} disabled={!attendees.length || propose.isPending} onChange={(event) => setAskReview(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-link)]" />
        <span>Ask attendees to review</span>
      </label>
      <p className="m-0 pl-6 text-xs leading-5 text-text-muted">
        {attendees.length ? attendees.map((attendee) => attendee.label).join(", ") : "Mention people under Attendees to ask them."}
      </p>
    </div> : null}
    {error ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
    <p role="status" className={notice ? "m-0 flex items-center gap-1.5 text-xs font-medium text-success" : "sr-only"}>
      {notice ? <CheckCircle2 size={13} aria-hidden="true" /> : null}{notice}
    </p>
  </section>;
}

function LineRow({ line, workspaceId, busy, pending, onPropose }: { line: DecisionLine; workspaceId: string; busy: boolean; pending: boolean; onPropose: () => void }) {
  return <div className="flex min-w-0 items-start gap-2.5 rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2.5">
    <Gavel size={14} aria-hidden="true" className="mt-1 shrink-0 text-brand-link" />
    <div className="min-w-0 flex-1">
      <p className="m-0 wrap-anywhere text-sm leading-6 text-text-primary">{line.question}</p>
      {line.proposedDecisionId ? <Link href={`/workspace/${workspaceId}/decisions/${line.proposedDecisionId}`} className="mt-0.5 inline-flex min-h-6 items-center text-xs font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
        Proposed · Open decision
      </Link> : null}
    </div>
    {line.proposedDecisionId ? null : <Button size="sm" variant="secondary" disabled={busy} onClick={onPropose} aria-label={`Propose: ${line.question}`}>
      {pending ? "Proposing…" : "Propose"}
    </Button>}
  </div>;
}

function ActionItems({ page, data }: { page: PageMeta; data: MeetingItems }) {
  const headingId = useId();
  const open = data.actionItems.filter((item) => !item.checked).length;
  return <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
    <SectionLabel as="h3" id={headingId}>Action items · {open} open</SectionLabel>
    {/* H5 slots (action items header): work rows fill their own component's body. */}
    {data.actionItems.some((item) => !item.checked && !item.task) ? <ConvertToTask workspaceId={page.workspaceId} pageId={page.id} all privatePage={page.access === "PRIVATE"} /> : null}
    {/* /H5 slots */}
    <ul aria-label="Action items" className="m-0 flex list-none flex-col gap-3 p-0">
      {data.actionItems.map((item) => <li key={item.id} className="border-t border-border-subtle pt-3 first:border-t-0 first:pt-0">
        <ActionItemRow item={item}>
          <FollowUpFor page={page} item={item} decisions={data.decisions} />
          {/* H5 slots (action item): work rows fill their own component's body. */}
          {item.checked && !item.task ? null : <ConvertToTask workspaceId={page.workspaceId} pageId={page.id} blockId={item.blockId} task={item.task} privatePage={page.access === "PRIVATE"} />}
          {/* /H5 slots */}
        </ActionItemRow>
      </li>)}
    </ul>
  </section>;
}

function FollowUpFor({ page, item, decisions }: { page: PageMeta; item: MeetingItems["actionItems"][number]; decisions: MeetingItems["decisions"] }) {
  const { setFollowUp } = useMeetingActions(page.id);
  const fieldId = useId();
  const error = meetingError(setFollowUp.error, "The follow-up could not be saved. Please try again.");
  if (!page.viewer.canEdit || !decisions.length) {
    if (!item.decision) return null;
    return <p className="m-0 mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-text-secondary">
      Follow-up for <Link href={`/workspace/${page.workspaceId}/decisions/${item.decision.id}`} className="min-w-0 truncate font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.decision.question}</Link>
      <DecisionStatus status={item.decision.status} />
    </p>;
  }
  const value = setFollowUp.isPending ? (setFollowUp.variables?.decisionId ?? "") : (item.decision?.id ?? "");
  return <div className="mt-2 flex min-w-0 flex-col gap-1">
    <label htmlFor={fieldId} className="text-xs font-medium text-text-secondary">Follow-up for</label>
    <select
      id={fieldId}
      value={value}
      disabled={setFollowUp.isPending}
      onChange={(event) => setFollowUp.mutate({ pageId: page.id, blockId: item.blockId, decisionId: event.target.value || null })}
      className="min-h-9 w-full min-w-0 rounded-lg border border-control-border bg-surface pl-2.5 text-sm text-text-primary !outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60"
    >
      <option value="">None</option>
      {decisions.map((decision) => <option key={decision.id} value={decision.id}>{decision.question}</option>)}
    </select>
    {error ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
  </div>;
}
