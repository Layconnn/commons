"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Menu } from "@chakra-ui/react";
import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";

import { editDecisionInputSchema } from "@repo/validators/decision";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { GuestDecisionView } from "@/components/guests/GuestDecisionView";
import { DecisionDissent } from "@/components/decision/DecisionDissent";
import { DecisionReviews } from "@/components/decision/DecisionReviews";
import { FailedAssumptionWarning, FollowThroughHistory } from "@/components/decision/FollowThroughHistory";
import { DecisionLinks } from "@/components/decision/DecisionLinks";
import { SaveButton } from "@/components/common/SaveButton";
import { DeleteDecisionDialog } from "@/components/decision/DeleteDecisionDialog";
import { DecisionDate, DecisionDay, decisionError } from "@/components/decision/decisionUI";
import { decisionDraftSchema, DecisionFields, draftFromRecord, editContent, type DecisionDraft } from "@/components/decision/decisionFields";
import { DecisionBadges } from "@/components/decision/DecisionBadges";
import { DecisionDetailsPanel } from "@/components/decision/DecisionDetailsPanel";
import { DecisionMoreMenu } from "@/components/decision/DecisionMoreMenu";
import { DecisionReasons } from "@/components/decision/DecisionReasons";
import { DecisionAlternatives, DecisionFollowUpText, DecisionWhy } from "@/components/decision/DecisionWhy";
import { recordHeading, sideHeading } from "@/components/decision/recordStyles";
import { RevisionHistory } from "@/components/decision/RevisionHistory";
import { finalizeBlocker } from "@/components/decision/TemplateFields";
import { ReplacementHistory } from "@/components/decision/ReplacementHistory";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { Attachments } from "@/components/files/Attachments";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { SupersedeDecisionDialog } from "@/components/decision/SupersedeDecisionDialog";
import { useAuth } from "@/hooks/useAuth";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useDecisionActions, useDecisionDetail, useDecisionRevisions, useReplacementHistory } from "@/hooks/useDecision";
import { useDecisionReviews } from "@/hooks/useDecisionReviews";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { timeAgo } from "@/components/activity/RecentActivity";
import { CreatedVia } from "@/components/integrations/CreatedVia";
import { Markdown } from "@/components/common/Markdown";
import { DecisionSource } from "@/components/decision/DecisionSource";
import { DecisionPagesPanel } from "@/components/pages/decisions/DecisionPagesPanel";
import { MessageSource } from "@/components/conversation/MessagePromotion";
import { RemindMeItem } from "@/components/scheduling/RemindMeItem";
import { PollSource } from "@/components/poll/PollSource";
import { DecisionFollowUps } from "@/components/pages/meeting/DecisionFollowUps";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { DecisionNumber } from "@/components/work/adr/DecisionNumber";
import { DownloadAdrItem } from "@/components/work/adr/DownloadAdrItem";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
import { DeliveryPanel } from "@/components/work/delivery/DeliveryPanel";
import { FollowUpBanner } from "@/components/work/delivery/FollowUpBanner";
import { FollowUpsAction } from "@/components/work/delivery/FollowUpsDialog";
import { AskScopeItem } from "@/components/intelligence/ask/AskScopeItem";
import { AiAssistedBadge } from "@/components/intelligence/draft/AiAssistedBadge";
import { DecisionChecks } from "@/components/intelligence/checks/DecisionChecks";
import { FinalizeNotices } from "@/components/premises/record/FinalizeNotices";
import { RecordNotices } from "@/components/premises/record/RecordNotices";
import { ReopenedBand } from "@/components/premises/record/ReopenedBand";
import { initialAnswers } from "@/components/premises/writing/initialAnswers";
import type { premisePayload } from "@/components/premises/writing/usePremiseNotices";
import { useDecisionCheck } from "@/components/intelligence/checks/useDecisionCheck";
import { AuthorityNote } from "@/components/permissions/AuthorityNote";
import { TeamChip } from "@/components/teams/TeamChip";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { dialogPanelClasses, dialogTitleClasses, menuItemClasses, overlayLabelClasses, scrimClasses } from "@/components/ui/overlay";

const inlineLink = "font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2";
const aside = "max-w-[68ch] whitespace-pre-wrap wrap-anywhere border-l-2 pl-4 text-sm leading-6 text-text-secondary";

// Where the list is not beside the record (under 1,600 px), the way back to it,
// with the filters it had.
function BackToDecisions({ workspaceId }: { workspaceId: string }) {
  const filters = useSearchParams().toString();
  return <Link href={`/workspace/${workspaceId}/decisions${filters ? `?${filters}` : ""}`} className="mb-5 inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-brand-link hover:underline pointer-coarse:min-h-11 min-[1600px]:hidden"><ArrowLeft size={16} aria-hidden="true" /> Back to decisions</Link>;
}

function DecisionContent({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const decision = useDecisionDetail(workspaceId, decisionId);
  const { user } = useAuth();
  const { edit, finalize } = useDecisionActions(workspaceId);
  // Intelligence (H6 FR-37, FR-39): finalize runs through the decision check.
  const finalizeCheck = useDecisionCheck({ workspaceId, mode: "finalize" });
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [superseding, setSuperseding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editVersion, setEditVersion] = useState<number | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const finalizeButton = useRef<HTMLButtonElement>(null);
  const supersedeButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmationRef = useRef<HTMLDivElement>(null);
  const saving = useRef(false);
  const form = useForm<DecisionDraft>({ resolver: zodResolver(decisionDraftSchema), shouldFocusError: true });
  const uploader = useUploader(workspaceId);
  const premises = useRef<(() => ReturnType<typeof premisePayload>) | null>(null);
  const [filesProblem, setFilesProblem] = useState<string | null>(null);
  useEffect(() => { if (confirming) confirmationRef.current?.focus(); }, [confirming]);
  const revisions = useDecisionRevisions(workspaceId, decisionId, Boolean(decision.data && !decision.error));
  const reviews = useDecisionReviews(workspaceId, decisionId, Boolean(decision.data && !decision.error));
  const reviewSummary = reviews.data?.summary;
  // Finalizing before the rule is met needs a recorded reason (decision reviews, FR-9).
  const needsOverride = Boolean(reviewSummary && !reviewSummary.met);
  const waitingFor = reviews.data?.reviews.filter((review) => review.state === "PENDING" || review.state === "OBJECTED").map((review) => review.reviewerLabel).join(", ") ?? "";
  const replacementHistory = useReplacementHistory(workspaceId, decisionId, Boolean(decision.data && !decision.error && decision.data.status !== "PROPOSED"));
  const allRevisions = revisions.data?.pages.flatMap((page) => page.items) ?? [];
  const finalization = allRevisions.find((revision) => revision.action === "FINALIZE");
  const denied = [workspace.error?.data?.code, decision.error?.data?.code, revisions.error?.data?.code, replacementHistory.error?.data?.code].some((code) => code === "FORBIDDEN" || code === "UNAUTHORIZED") || [revisions.error?.data?.code, replacementHistory.error?.data?.code].includes("NOT_FOUND");
  const actionAccessLost = [edit.error?.data?.code, finalize.error?.data?.code].some((code) => code === "FORBIDDEN" || code === "UNAUTHORIZED" || code === "NOT_FOUND");
  const missing = workspace.error?.data?.code === "NOT_FOUND" || decision.error?.data?.code === "NOT_FOUND" || Boolean(decision.data && decision.data.workspaceId !== workspaceId);
  const capabilities = useCapabilities(workspaceId);
  const role = workspace.data?.viewerRole;
  const manager = role === "ADMIN" || role === "OWNER";
  // Stewards: the creator, the owner or a manager (signature depth FRD, Permissions).
  const steward = Boolean(user && workspace.data && !workspace.error && decision.data && (manager || decision.data.createdById === user.id || decision.data.ownerId === user.id));
  const canEdit = Boolean(steward && decision.data?.status === "PROPOSED");
  // By role or grant, for this decision's team when the grant is scoped to it
  // (H7 FR-17, FR-19); the server checks again.
  const mayFinalize = capabilities.can("FINALIZE_DECISION", { teamId: decision.data?.teamId });
  const canFinalize = Boolean(user && workspace.data && !workspace.error && decision.data?.status === "PROPOSED" && mayFinalize);
  const canSupersede = Boolean(user && workspace.data && !workspace.error && decision.data?.status === "DECIDED" && mayFinalize);
  // Records in a replacement history stay; the server enforces the same rule.
  const linked = Boolean(decision.data?.previousDecision || decision.data?.supersession);
  const canDelete = Boolean(user && workspace.data && !workspace.error && decision.data && !linked && (manager || (decision.data.status === "PROPOSED" && decision.data.createdById === user.id)));

  // What this page last displayed, so a live deletion or loss of access can be
  // named instead of turning into a generic error.
  const [shown, setShown] = useState<{ question: string; workspaceName?: string } | null>(null);
  const displayed = Boolean(decision.data && !decision.isLoading && !denied && !actionAccessLost && !missing);
  if (displayed && decision.data && (shown?.question !== decision.data.question || (workspace.data?.name && shown?.workspaceName !== workspace.data.name))) {
    setShown({ question: decision.data.question, workspaceName: workspace.data?.name ?? shown?.workspaceName });
  }

  // Taken away while open, by a live update (live updates FR-16): say what
  // happened in place. Without access, nothing cached is shown again.
  if (shown && (denied || actionAccessLost || missing)) {
    // "Not found" after it was shown means deleted; only a refusal means the
    // member lost access.
    const lostAccess = [workspace.error, decision.error, revisions.error, replacementHistory.error, edit.error, finalize.error]
      .some((error) => error?.data?.code === "FORBIDDEN" || error?.data?.code === "UNAUTHORIZED");
    return <div className="py-4">
      <div role="alert" className="max-w-[60ch]">
        <p className="type-section-title">{lostAccess ? `You no longer have access to ${shown.workspaceName ?? "this workspace"}.` : "This decision was deleted."}</p>
        {lostAccess ? null : <p className="mt-1 text-sm text-text-secondary">&ldquo;{shown.question}&rdquo;</p>}
        <Link href={lostAccess ? "/workspace" : `/workspace/${workspaceId}/decisions`} className="mt-3 inline-flex min-h-10 items-center font-semibold text-brand-link hover:text-brand-link-hover">{lostAccess ? "Go to Home" : "Back to Decisions"}</Link>
      </div>
    </div>;
  }
  if (denied || actionAccessLost) return <div className="max-w-[52rem] space-y-4"><ErrorState title="Decision access restricted" description="You may no longer have access to this workspace's decisions." /><Link href="/workspace" className="font-semibold text-brand-link">All workspaces</Link></div>;
  if (decision.isLoading && !decision.data) return <div className="py-4"><LoadingState label="Loading decision..." /></div>;
  if (missing || (!decision.data && !decision.isLoading)) return <div className="max-w-[52rem] space-y-4 py-8"><ErrorState title={missing ? "Decision unavailable" : "Could not load decision"} description={missing ? "This decision may have been removed or belongs to another workspace." : "Please try again."} onRetry={missing ? undefined : () => void decision.refetch()} retrying={decision.isFetching} /><Link href={`/workspace/${workspaceId}/decisions`} className="font-semibold text-brand-link">Back to decisions</Link></div>;
  if (!decision.data) return null;
  const record = decision.data;

  const startEdit = () => {
    edit.reset();
    form.reset(draftFromRecord(record));
    setEditVersion(record.version);
    uploader.reset(record.attachments);
    setFilesProblem(null);
    setEditing(true);
    requestAnimationFrame(() => form.setFocus("question"));
  };
  const stopEdit = () => { setEditing(false); edit.reset(); requestAnimationFrame(() => {
    editButton.current?.focus();
    // On a phone Edit may be under "More", and its own button cannot take focus.
    if (document.activeElement !== editButton.current) moreButton.current?.focus();
  }); };
  const onEdit = (event: FormEvent<HTMLFormElement>) => {
    if (saving.current || editVersion === null) { event.preventDefault(); return; }
    const problem = uploadBlocker(uploader);
    setFilesProblem(problem);
    if (problem) { event.preventDefault(); return; }
    saving.current = true;
    void form.handleSubmit(async (draft) => {
      const parsed = editDecisionInputSchema.safeParse({ workspaceId, decisionId, expectedVersion: editVersion, ...editContent(draft), ...premises.current?.(), attachmentIds: uploader.attachmentIds });
      if (!parsed.success) { saving.current = false; return; }
      try { await edit.mutateAsync(parsed.data); stopEdit(); } catch { /* Keep the draft and its base version. */ } finally { saving.current = false; }
    }, () => { saving.current = false; })(event);
  };
  const onFinalize = async () => {
    if (needsOverride && overrideReason.trim().length < 10) return;
    // H6 slots (finalize action): intelligence rows replace their own placeholder with one line.
    // H6 row 6: finalize runs through finalizeCheck.run(...), which passes the check dialog's choice as check.
    // /H6 slots
    try {
      await finalizeCheck.run({ question: record.question, outcome: record.outcome ?? undefined, rationale: record.rationale ?? undefined, type: record.type, decisionId }, async (check) => {
        await finalize.mutateAsync({ workspaceId, decisionId, expectedVersion: record.version, ...(needsOverride ? { overrideReason: overrideReason.trim() } : {}), ...(check ? { check } : {}) });
        setConfirming(false); requestAnimationFrame(() => headingRef.current?.focus());
      });
    }
    catch { /* The error and refresh action stay in the confirmation. */ }
  };

  const pill = record.status === "PROPOSED" ? { tone: "proposal" as const, label: "Proposal" } : record.status === "DECIDED" ? { tone: "decided" as const, label: "Decided" } : { tone: "replaced" as const, label: "Replaced" };
  const files = record.attachments.length;
  const blocker = finalizeBlocker(record);

  // Every action but the next step is under "More" (arch redesign FR-24). Edit
  // joins them on a phone when Finalize is there to be the next step.
  const editInMore = !editing && canEdit && canFinalize;
  return <div className="min-w-0 pb-8">
    <TopBarActions>
      <SaveButton workspaceId={workspaceId} target={{ decisionId }} label="decision" />
      {!editing && canEdit ? <Button ref={editButton} variant="secondary" className={editInMore ? "max-lg:hidden" : ""} onClick={startEdit}>Edit proposal</Button> : null}
      {!editing && canFinalize ? <Button ref={finalizeButton} variant="primary" onClick={() => { finalize.reset(); setOverrideReason(""); setConfirming(true); }} disabled={Boolean(blocker)} title={blocker ?? undefined}><span>Finalize<span className="max-sm:sr-only"> decision</span></span></Button> : null}
      {canSupersede ? <Button ref={supersedeButton} variant="secondary" onClick={() => setSuperseding(true)}><span>Supersede<span className="max-sm:sr-only"> decision</span></span></Button> : null}
      <DecisionMoreMenu ref={moreButton}>
        {editInMore ? <Menu.Item value="edit" onSelect={() => window.setTimeout(startEdit, 0)} unstyled className={`${menuItemClasses} cursor-pointer lg:hidden`}><Pencil size={15} aria-hidden="true" /> Edit proposal</Menu.Item> : null}
        {/* H3 slots (record actions): real-time rows replace their own placeholder with one line. */}
        <RemindMeItem workspaceId={workspaceId} target={{ decisionId }} variant="menu" />
        {/* /H3 slots */}
        {/* H5 slots (record actions): work rows replace their own placeholder with one line. */}
        <FollowUpsAction workspaceId={workspaceId} decisionId={decisionId} />
        <DownloadAdrItem workspaceId={workspaceId} decisionId={decisionId} number={record.number} variant="menu" />
        {/* /H5 slots */}
        {/* H6 slots (record actions): intelligence rows fill their own component's body. */}
        <AskScopeItem workspaceId={workspaceId} kind="decision" id={decisionId} label={record.question} variant="menu" />
        {/* /H6 slots */}
        {!editing && canDelete ? <Menu.Item value="delete" onSelect={() => window.setTimeout(() => setDeleting(true), 0)} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}><Trash2 size={15} aria-hidden="true" /> {record.status === "PROPOSED" ? "Delete proposal" : "Delete decision"}</Menu.Item> : null}
      </DecisionMoreMenu>
    </TopBarActions>

    <Suspense fallback={null}><BackToDecisions workspaceId={workspaceId} /></Suspense>

    <article className="canopy-rise leading-[1.5]">
      {/* Public Premises slot (above everything, FR-35): A8 fills ReopenedBand's body. */}
      <ReopenedBand workspaceId={workspaceId} decisionId={decisionId} version={record.version} />
      <header>
        <h1 ref={headingRef} tabIndex={-1} className="type-canopy-title m-0 text-[2.125rem] wrap-anywhere outline-none min-[801px]:text-[2.875rem]">{record.question}</h1>
        {record.decidedAt ? <p className="mt-3 text-[1.0625rem] text-text-secondary">Decided on <DecisionDay value={record.decidedAt} />{finalization ? <> by <strong className="font-semibold text-text-primary">{finalization.actorLabel}</strong><AuthorityNote authority={record.finalizedAuthority} team={record.finalizedTeam} /></> : revisions.hasNextPage ? ". Load more history to see who finalized it." : !revisions.isLoading && !revisions.error ? ". Finalizer unavailable." : null}</p> : null}
        <p className={`${record.decidedAt ? "mt-1 text-sm" : "mt-3 text-[1.0625rem]"} text-text-secondary`}>
          Proposed <time dateTime={new Date(record.createdAt).toISOString()} title={new Date(record.createdAt).toLocaleString()}>{timeAgo(record.createdAt)}</time> by <strong className="font-semibold text-text-primary">{record.createdByLabel}</strong>{record.createdVia && record.createdVia !== "APP" ? <> <CreatedVia via={record.createdVia} /></> : null}, from {record.pageSource
            // Proposed from a page (H4 FR-30): linked for its readers only.
            ? record.pageSource.pageId
              ? <Link href={`/workspace/${workspaceId}/pages/${record.pageSource.pageId}${record.pageSource.blockId ? `#b-${record.pageSource.blockId}` : ""}`} className={inlineLink}>{record.pageSource.title}</Link>
              : record.pageSource.title
            : record.sourceDiscussionId
            ? <Link href={`/workspace/${workspaceId}/discussions/${record.sourceDiscussionId}`} className={inlineLink}>{record.sourceDiscussionTitle}</Link>
            : <>{record.sourceDiscussionTitle} (original discussion unavailable)</>}
        </p>
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
          <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
          {record.status === "DECIDED" ? <span className="text-xs font-semibold text-success">Current decision</span> : null}
          <DecisionBadges type={record.type} confidence={record.confidence} reversibility={record.reversibility} showGeneral />
          {/* H5 slots (record header): work rows replace their own placeholder with one line. */}
          <DeliveryChip workspaceId={workspaceId} decisionId={decisionId} />
          <DecisionNumber number={record.number} />
          {/* /H5 slots */}
          {/* H6 slots (record header): intelligence rows fill their own component's body. */}
          <AiAssistedBadge aiAssisted={record.aiAssisted} />
          {/* /H6 slots */}
          {/* H7 slots (record header): enterprise rows fill their own component's body. */}
          <TeamChip workspaceId={workspaceId} teamId={record.teamId} />
          {/* /H7 slots */}
          <span className="text-xs text-text-secondary">Version {record.version}{files ? ` · ${files} ${files === 1 ? "file" : "files"}` : ""}</span>
        </div>
        {record.previousDecision ? <p className="mt-4 text-sm text-text-secondary">Replaces <Link href={`/workspace/${workspaceId}/decisions/${record.previousDecision.id}`} className={`wrap-anywhere ${inlineLink}`}>{record.previousDecision.question}</Link></p> : null}
        {finalization?.overrideReason ? <p className={`${aside} mt-4 border-warning`}><strong className="font-semibold text-text-primary">Finalized before the review rule was met.</strong> {finalization.overrideReason}</p> : null}
        {record.supersession ? <div className="mt-6 border-y border-border bg-status-replaced/50 px-5 py-4 text-sm leading-6 text-text-secondary">
          <p className="type-card-title wrap-anywhere">Replaced by {record.replacementDecision ? <Link href={`/workspace/${workspaceId}/decisions/${record.replacementDecision.id}`} className={inlineLink}>{record.replacementDecision.question}</Link> : "a decision that is unavailable"}</p>
          <p className="mt-2 max-w-[68ch] whitespace-pre-wrap wrap-anywhere text-base text-text-primary">{record.supersession.reason}</p>
          <p className="mt-1 text-xs">Authorized by {record.supersession.authorizedByLabel} · <DecisionDate value={record.supersession.createdAt} /></p>
        </div> : null}
        {decision.error && decision.data ? <p role="alert" className="mt-5 text-sm text-danger">This decision could not be refreshed. Check again before making changes.</p> : null}
      </header>

      <div className="mt-10 grid min-w-0 items-start gap-x-12 gap-y-12 min-[1080px]:grid-cols-[minmax(0,1fr)_306px]">
        <div className="flex min-w-0 flex-col gap-[46px]">
          {editing && canEdit ? <form onSubmit={onEdit} noValidate className="space-y-4 rounded-sm border border-border bg-surface p-5 sm:p-6">
            <div><h2 className={recordHeading}>Edit proposal</h2><p className="mt-1 text-sm text-text-secondary">Changes create a new revision. Finalized content cannot be edited.</p></div>
            <AttachmentComposer uploader={uploader} disabled={edit.isPending}>
              <DecisionFields prefix="edit-decision" form={form} disabled={edit.isPending} premisesRef={premises} answers={initialAnswers(record.premiseNotices, user?.id)} />
            </AttachmentComposer>
            {filesProblem ? <p role="alert" className="text-sm text-danger">{filesProblem}</p> : null}
            {edit.error ? <div role="alert" className="text-sm text-danger">{decisionError(edit.error, edit.error.data?.code === "BAD_REQUEST" && edit.error.message ? `${edit.error.message} Your draft is still here.` : "Could not save changes. Your draft is still here.")}{edit.error.data?.code === "CONFLICT" ? <button type="button" onClick={() => void decision.refetch()} className="ml-2 font-semibold underline">Refresh latest version (then cancel to reopen the editor)</button> : null}</div> : null}
            <div className="flex flex-wrap gap-2 border-t border-border pt-4"><Button type="submit" variant="primary" disabled={edit.isPending || form.formState.isSubmitting}>{edit.isPending ? "Saving..." : "Save revision"}</Button><Button variant="ghost" disabled={edit.isPending} onClick={stopEdit}>Cancel</Button></div>
          </form> : <>
            <section aria-labelledby="outcome-heading" className="min-w-0">
              <h2 id="outcome-heading" className={recordHeading}>{record.status === "PROPOSED" ? "Proposed outcome" : "Outcome"}</h2>
              <div className="mt-2.5 max-w-[60ch] wrap-anywhere text-[1.1875rem] leading-normal text-text-primary">{record.outcome ? <Markdown text={record.outcome} /> : <span className="text-base text-text-secondary">Not recorded yet.</span>}</div>
            </section>
            {/* Public Premises slot (record body, FR-68): A13b fills RecordNotices's body. */}
            <RecordNotices workspaceId={workspaceId} decisionId={decisionId} version={record.version} canAnswer={steward} />
            <FailedAssumptionWarning record={record} />
          </>}
          {/* Editable on its own, so it stays while the proposal's text is edited. */}
          <DecisionReasons workspaceId={workspaceId} decisionId={decisionId} record={record} steward={steward} />
          {editing && canEdit ? null : <>
            <DecisionWhy record={record} />
            <DecisionAlternatives record={record} />
            <DecisionFollowUpText record={record} />
            {files ? <section aria-labelledby="files-heading" className="min-w-0"><h2 id="files-heading" className={recordHeading}>Files · {files}</h2><Attachments attachments={record.attachments} /></section> : null}
            {/* H2 sections (record body): signature depth rows replace their own placeholder with one line,
                using workspaceId, decisionId, record (decision.getById) and steward. Keep the blank lines between rows. */}
            <DecisionSource workspaceId={workspaceId} discussionId={record.sourceDiscussionId} source={record.source} />

            {/* /H2 sections */}
            {/* H3 slots (record body, sources): real-time rows replace their own placeholder with one line. */}
            {record.pollSource ? null : <MessageSource workspaceId={workspaceId} source={record.conversationSource} />}
            <PollSource workspaceId={workspaceId} source={record.pollSource} conversation={record.conversationSource} />
            {/* /H3 slots */}
            {/* H4 slots (record body): knowledge rows replace their own placeholder with one line. */}
            <DecisionPagesPanel workspaceId={workspaceId} decisionId={decisionId} />
            <DecisionFollowUps workspaceId={workspaceId} decisionId={decisionId} />
            {/* /H4 slots */}
            {/* H5 slots (record body): work rows fill their own component's body. DeliveryPanel holds row 7's GitHubLinks for the decision. */}
            <FollowUpBanner workspaceId={workspaceId} decisionId={decisionId} />
            <DeliveryPanel workspaceId={workspaceId} decisionId={decisionId} />
            {/* /H5 slots */}
            {/* H6 slots (record body): intelligence rows fill their own component's body. */}
            <DecisionChecks workspaceId={workspaceId} decisionId={decisionId} />
            {/* /H6 slots */}
          </>}
        </div>

        <aside aria-label="About this decision" className="flex min-w-0 flex-col gap-[34px] border-border min-[1080px]:border-l min-[1080px]:pl-10">
          {/* H2 sections (beside the record): one line per row, same props as above. Keep the blank lines between rows. */}
          <DecisionDissent workspaceId={workspaceId} decisionId={decisionId} record={record} />

          {record.status === "PROPOSED" || reviews.data?.reviews.length ? <DecisionReviews workspaceId={workspaceId} decisionId={decisionId} authorId={record.createdById} finalized={record.status !== "PROPOSED"} /> : null}

          {/* Changes first, as a decision reads; then what came after it. */}
          <div className="flex min-w-0 flex-col gap-6">
            <div className="min-w-0">
              <h2 className={`${sideHeading} mb-3`}>History</h2>
              <RevisionHistory workspaceId={workspaceId} decisionId={decisionId} />
            </div>
            <ReplacementHistory workspaceId={workspaceId} decisionId={decisionId} history={replacementHistory} />
            <FollowThroughHistory workspaceId={workspaceId} decisionId={decisionId} record={record} />
          </div>

          <DecisionDetailsPanel workspaceId={workspaceId} decisionId={decisionId} record={record} steward={steward} />

          <DecisionLinks workspaceId={workspaceId} decisionId={decisionId} />
          {/* /H2 sections */}
        </aside>
      </div>
    </article>
    {superseding && canSupersede ? <SupersedeDecisionDialog workspaceId={workspaceId} oldDecision={{ id: record.id, question: record.question, version: record.version }} onClose={() => { setSuperseding(false); requestAnimationFrame(() => supersedeButton.current?.focus()); }} /> : null}
    {deleting && canDelete ? <DeleteDecisionDialog workspaceId={workspaceId} decision={{ id: record.id, question: record.question, version: record.version, status: record.status }} onClose={() => { setDeleting(false); requestAnimationFrame(() => moreButton.current?.focus()); }} /> : null}
    {confirming && canFinalize ? <div className={`${scrimClasses} z-50 flex items-center justify-center p-4`} onKeyDown={(event) => {
      if (event.key === "Escape" && !finalize.isPending) { setConfirming(false); requestAnimationFrame(() => finalizeButton.current?.focus()); }
      if (event.key === "Tab" && confirmationRef.current) {
        const controls = Array.from(confirmationRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), textarea"));
        const first = controls[0]; const last = controls[controls.length - 1];
        if (first && last && (event.shiftKey ? document.activeElement === first || document.activeElement === confirmationRef.current : document.activeElement === last || document.activeElement === confirmationRef.current)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      }
    }}>
      <div ref={confirmationRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="finalize-title" aria-describedby="finalize-description" className={`${dialogPanelClasses} w-full max-w-lg !rounded-sm p-5 sm:p-7`}>
        <p className={overlayLabelClasses}>Finalize</p>
        <h2 id="finalize-title" className={`${dialogTitleClasses} mt-1.5`}>Finalize this decision?</h2><p id="finalize-description" className="mt-3 text-sm leading-6 text-text-secondary">The outcome and rationale will become immutable. You can still read every earlier revision.</p>
        {!record.sourceDiscussionId ? <p className="mt-3 rounded-sm border-l-2 border-info bg-surface-subtle px-3 py-2 text-sm text-text-secondary">The supporting discussion is unavailable. Its title has been retained: {record.sourceDiscussionTitle}.</p> : null}
        {needsOverride && reviewSummary ? <div className="mt-4 space-y-2 rounded-sm border-l-[3px] border-attention bg-attention-soft px-3.5 py-3">
          <p className="text-sm text-text-primary"><strong>The review rule is not met.</strong> {reviewSummary.rule === "ALL" ? `Waiting for ${waitingFor}.` : `It needs ${reviewSummary.needed} ${reviewSummary.needed === 1 ? "approval" : "approvals"} and has ${reviewSummary.approved}.`}</p>
          <label htmlFor="override-reason" className="block text-sm font-medium text-text-primary">Why finalize anyway? This is shown on the decision.</label>
          <textarea id="override-reason" rows={3} maxLength={2000} value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} aria-describedby="override-help" className="w-full rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary" />
          <p id="override-help" className="text-xs text-text-muted">At least 10 characters.</p>
        </div> : null}
        {/* Public Premises slot (finalize, FR-69): A13b fills FinalizeNotices's body. */}
        <FinalizeNotices workspaceId={workspaceId} decisionId={decisionId} />
        {finalize.error ? <div role="alert" className="mt-4 text-sm text-danger">{decisionError(finalize.error, "Finalization failed. Please try again.")}{finalize.error.data?.code === "CONFLICT" ? <button type="button" onClick={() => { setConfirming(false); void decision.refetch(); requestAnimationFrame(() => headingRef.current?.focus()); }} className="ml-2 font-semibold underline">Review latest version</button> : null}</div> : null}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button variant="ghost" disabled={finalize.isPending} onClick={() => { setConfirming(false); requestAnimationFrame(() => finalizeButton.current?.focus()); }}>Cancel</Button><Button variant="primary" disabled={finalize.isPending || finalizeCheck.checking || (needsOverride && overrideReason.trim().length < 10)} onClick={() => void onFinalize()}>{finalizeCheck.status ?? (finalize.isPending ? "Finalizing..." : needsOverride ? "Finalize anyway" : "Confirm finalization")}</Button></div>
      </div>
    </div> : null}
    {finalizeCheck.dialog}
  </div>;
}

export default function DecisionDetailPage() {
  const { workspaceId, decisionId } = useParams<{ workspaceId: string; decisionId: string }>();
  const guest = useViewerIsGuest();
  if (guest) return <GuestDecisionView key={decisionId} workspaceId={workspaceId} decisionId={decisionId} />;
  return <DecisionContent key={`${workspaceId}:${decisionId}`} workspaceId={workspaceId} decisionId={decisionId} />;
}
