"use client";

import { ArrowUpRight, CheckCircle2, ClipboardList, Gavel, Link2, LoaderCircle, Scale } from "lucide-react";
import { useId, useState } from "react";

import type { DecisionLine, MeetingItems } from "@repo/validators/meeting";
import type { PageMeta } from "@repo/validators/page";
import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SidePanelFrame } from "@/components/pages/SidePanel";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { SelectField } from "@/components/work/RowFields";
import { useCopyLink } from "@/components/work/useCopyLink";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { EMPTY_COPY, privateProposeWarning } from "@/lib/pages/labels";
import { ConvertToTask } from "@/components/work/delivery/ConvertToTask";

import { actionItemName, useActionItemMenu } from "./ActionItemActions";
import { ActionItemTable, type ActionItemEntry } from "./ActionItemTable";
import { meetingError, useMeetingActions, useMeetingItems } from "./useMeeting";

// "From these notes" (knowledge FRD, F14; FR-65 to FR-68): decision lines to
// propose, one at a time or all at once (each line once, even when pressed
// twice), optionally asking the attendees to review; and action items with
// their owner, due date, done state and "Follow-up for" a decision from this
// page. Both are tables: a line has its menu, and each change its dialog. Docked on the right at 1280 px and wider, a bottom sheet below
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
    return <div className="flex flex-col items-start gap-2 py-6">
      <ClipboardList size={20} aria-hidden="true" className="text-text-muted" />
      <p className="m-0 text-sm text-text-secondary">{EMPTY_COPY.meeting}</p>
    </div>;
  }
  // Escape in a row's menu (a portal) closes the menu, not the panel.
  return <div className="flex min-w-0 flex-col gap-6" onKeyDown={(event) => { if (!event.currentTarget.contains(event.target as Node)) event.stopPropagation(); }}>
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
  const [proposing, setProposing] = useState<DecisionLine | null>(null);
  const { copyLink, notice: linkNotice } = useCopyLink();
  const decisionHref = (id: string) => `/workspace/${page.workspaceId}/decisions/${id}`;
  const headingId = useId();
  const reviewId = useId();
  const open = data.decisionLines.filter((line) => !line.proposedDecisionId);
  const attendees = data.attendees;
  const error = meetingError(propose.error, "Those lines could not be proposed. Please try again.");
  const proposingAll = propose.isPending && pending.length > 1;

  const run = (blockIds: string[], onDone?: () => void) => {
    setNotice("");
    setPending(blockIds);
    propose.mutate(
      { pageId: page.id, blockIds, reviewerIds: askReview ? attendees.map((attendee) => attendee.id) : [], idempotencyKey: newKey() },
      {
        onSuccess: (result) => {
          const made = result.created.length;
          onDone?.();
          setNotice(made ? `Proposed ${plural(made, "decision", "decisions")}.` : "Already proposed.");
        },
        onSettled: () => setPending([]),
      },
    );
  };

  return <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
    <div className="flex min-h-8 items-center justify-between gap-2">
      <h3 id={headingId} className="type-card-title m-0">Decisions · {data.decisionLines.length}</h3>
      {open.length > 1 ? <Button size="sm" variant="primary" disabled={propose.isPending} onClick={() => run(open.map((line) => line.blockId))}
        icon={proposingAll ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : undefined}>
        {proposingAll ? "Proposing…" : `Propose all (${open.length})`}
      </Button> : null}
    </div>
    {page.access === "PRIVATE" && open.length ? <p className="m-0 rounded-lg border-l-2 border-attention bg-surface-subtle px-3 py-2 text-xs leading-5 text-text-secondary">
      {privateProposeWarning(workspace.data?.name ?? "this workspace")}
    </p> : null}
    <DataTable
      label="Decision lines"
      hideHeader
      rows={data.decisionLines}
      rowKey={(line) => line.blockId}
      rowName={(line) => line.question}
      columns={[
        { key: "line", header: "Decision", cell: (line) => <RowTitle icon={<Gavel size={14} aria-hidden="true" className="text-text-muted" />}>{line.question}</RowTitle> },
        { key: "state", header: "State", width: "w-24", cell: (line) => line.proposedDecisionId ? "Proposed" : "Not proposed" },
      ]}
      actions={(line) => line.proposedDecisionId
        ? [
          { key: "open", label: "Open decision", icon: ArrowUpRight, href: decisionHref(line.proposedDecisionId) },
          { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(decisionHref(line.proposedDecisionId!)) },
        ]
        : [{ key: "propose", label: "Propose", icon: Gavel, disabled: propose.isPending, onSelect: () => { propose.reset(); setProposing(line); } }]}
    />
    {linkNotice}
    {proposing ? <DialogLayer><ActionModal title="Propose this decision?" description={<>“{proposing.question}” becomes a proposed decision, and its line in the page links to it.</>}
      confirmLabel="Propose" busyLabel="Proposing…" busy={propose.isPending} error={error} onClose={() => setProposing(null)} onConfirm={() => run([proposing.blockId], () => setProposing(null))}>
      {page.access === "PRIVATE" ? <p className="m-0 text-sm leading-6 text-text-secondary">{privateProposeWarning(workspace.data?.name ?? "this workspace")}</p> : null}
      {attendees.length ? <label className="mt-3 flex min-h-6 items-start gap-2 text-sm text-text-primary">
        <input type="checkbox" checked={askReview} disabled={propose.isPending} onChange={(event) => setAskReview(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-link)]" />
        <span>Ask {attendees.map((attendee) => attendee.label).join(", ")} to review</span>
      </label> : null}
    </ActionModal></DialogLayer> : null}
    {open.length ? <div className="flex flex-col gap-1">
      <label htmlFor={reviewId} className="flex min-h-6 items-start gap-2 text-sm text-text-primary">
        <input id={reviewId} type="checkbox" checked={askReview} disabled={!attendees.length || propose.isPending} onChange={(event) => setAskReview(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-link)]" />
        <span>Ask attendees to review</span>
      </label>
      <p className="m-0 pl-6 text-xs leading-5 text-text-muted">
        {attendees.length ? attendees.map((attendee) => attendee.label).join(", ") : "Mention people under Attendees to ask them."}
      </p>
    </div> : null}
    {error && !proposing ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
    <p role="status" className={notice ? "m-0 flex items-center gap-1.5 text-xs font-medium text-success" : "sr-only"}>
      {notice ? <CheckCircle2 size={13} aria-hidden="true" /> : null}{notice}
    </p>
  </section>;
}

function ActionItems({ page, data }: { page: PageMeta; data: MeetingItems }) {
  const headingId = useId();
  const menu = useActionItemMenu();
  const [following, setFollowing] = useState<ActionItemEntry | null>(null);
  const open = data.actionItems.filter((item) => !item.checked).length;
  const canFollow = page.viewer.canEdit && data.decisions.length > 0;
  return <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
    <h3 id={headingId} className="type-card-title m-0">Action items · {open} open</h3>
    {/* H5 slots (action items header): work rows fill their own component's body. */}
    {data.actionItems.some((item) => !item.checked && !item.task) ? <ConvertToTask workspaceId={page.workspaceId} pageId={page.id} all privatePage={page.access === "PRIVATE"} /> : null}
    {/* /H5 slots */}
    <ActionItemTable label="Action items" showOwner hideHeader menu={menu}
      items={data.actionItems.map((item) => ({ ...item, privatePage: page.access === "PRIVATE" }))}
      more={(item) => canFollow ? [{ key: "follow", label: "Change follow-up", icon: Scale, onSelect: () => setFollowing(item) }] : []} />
    <DialogLayer>
      {menu.dialogs}
      {following ? <FollowUpDialog page={page} item={following} decisions={data.decisions} onClose={() => setFollowing(null)} /> : null}
    </DialogLayer>
  </section>;
}

function FollowUpDialog({ page, item, decisions, onClose }: { page: PageMeta; item: ActionItemEntry; decisions: MeetingItems["decisions"]; onClose: () => void }) {
  const { setFollowUp } = useMeetingActions(page.id);
  const [decisionId, setDecisionId] = useState(item.decision?.id ?? "");
  return <ActionModal title="Change follow-up" description={actionItemName(item)} confirmLabel="Save" busy={setFollowUp.isPending}
    error={meetingError(setFollowUp.error, "The follow-up could not be saved. Please try again.")} onClose={onClose}
    onConfirm={() => setFollowUp.mutate({ pageId: page.id, blockId: item.blockId, decisionId: decisionId || null }, { onSuccess: onClose })}>
    <SelectField label="Follow-up for" value={decisionId} onChange={setDecisionId} options={[{ value: "", label: "None" }, ...decisions.map((decision) => ({ value: decision.id, label: decision.question }))]} />
  </ActionModal>;
}
