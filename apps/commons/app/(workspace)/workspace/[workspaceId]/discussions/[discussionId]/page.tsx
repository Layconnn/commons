"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Ellipsis, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useForm, useWatch } from "react-hook-form";

import { updateDiscussionInputSchema, type UpdateDiscussionInput } from "@repo/validators/discussion";
import { CommentList } from "@/components/comment/CommentList";
import { CreateCommentForm } from "@/components/comment/CreateCommentForm";
import { discussionActionError } from "@/components/discussion/discussionErrors";
import { EditedButton } from "@/components/discussion/EditHistory";
import { useCommentList } from "@/hooks/useComment";
import { ActionModal } from "@/components/common/ActionModal";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { MarkdownField } from "@/components/common/MarkdownField";
import { Markdown } from "@/components/common/Markdown";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { Attachments } from "@/components/files/Attachments";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { ReactionBar } from "@/components/common/ReactionBar";
import { FollowControl } from "@/components/discussion/FollowControl";
import { SaveButton } from "@/components/common/SaveButton";
import { useDiscussionReactions } from "@/hooks/useReactions";
import { ErrorState } from "@/components/common/StateNotice";
import { GuestLabel } from "@/components/common/GuestLabel";
import { useAuth } from "@/hooks/useAuth";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useDiscussionActions, useDiscussionContext, useDiscussionDetail } from "@/hooks/useDiscussion";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { resolveUserIdentity } from "@/lib/user-identity";
import { CreateDecisionForm } from "@/components/decision/CreateDecisionForm";
import { DecisionDay } from "@/components/decision/decisionUI";
import { field, recordHeading } from "@/components/decision/recordStyles";
import { CreatedVia } from "@/components/integrations/CreatedVia";
import { DiscussionContext } from "@/components/discussion/DiscussionContext";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { afterMenu } from "@/components/ui/RowMenu";
import { KeptDraft } from "@/components/live/KeptDraft";
import { draftKey } from "@/lib/live/drafts";
import { PromoteSelectionBar, usePromotionSource } from "@/components/comment/PromoteToDecision";
import { OpenQuestions } from "@/components/discussion/OpenQuestions";
import { useDiscussionQuestions } from "@/hooks/useQuestions";

const backLink = "inline-flex min-h-9 items-center gap-2 font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11";

function DiscussionSkeleton() {
  return (
    <div role="status" aria-label="Loading discussion" className="w-full animate-pulse motion-reduce:animate-none">
      <span className="sr-only">Loading discussion...</span>
      <div aria-hidden="true">
        <div className="h-11 w-[min(38rem,85%)] rounded-sm bg-surface-active" />
        <div className="mt-4 h-5 w-56 rounded-sm bg-surface-active" />
        <div className="mt-[34px] grid gap-12 min-[1080px]:grid-cols-[minmax(0,1fr)_306px]">
          <div>{[1, 2, 3].map((item) => <div key={item} className="space-y-2.5 border-t border-border py-6">
            <div className="h-4 w-40 rounded-sm bg-surface-active" />
            <div className="h-4 w-[92%] rounded-sm bg-surface-active" />
            <div className="h-4 w-[70%] rounded-sm bg-surface-active" />
          </div>)}</div>
          <div className="hidden h-40 rounded-sm bg-surface-active min-[1080px]:block" />
        </div>
      </div>
    </div>
  );
}

function DiscussionReactions({ workspaceId, discussionId }: { workspaceId: string; discussionId: string }) {
  const reactions = useDiscussionReactions(workspaceId, discussionId);
  return <ReactionBar workspaceId={workspaceId} discussionId={discussionId} reactions={reactions.data?.discussion ?? []} disabled={!reactions.data} />;
}

export default function DiscussionDetailPage() {
  const { workspaceId, discussionId } = useParams<{ workspaceId: string; discussionId: string }>();
  const router = useRouter();
  const discussion = useDiscussionDetail(discussionId);
  const workspace = useWorkspaceDetail(workspaceId);
  const { user } = useAuth();
  const { update, remove } = useDiscussionActions(workspaceId);
  const discussionDenied = [discussion.error?.data?.code, workspace.error?.data?.code]
    .some((code) => code === "FORBIDDEN" || code === "UNAUTHORIZED");
  const workspaceMismatch = Boolean(discussion.data && discussion.data.workspaceId !== workspaceId);
  const panel = useDiscussionContext(workspaceId, discussionId, Boolean(discussion.data && !discussionDenied && !workspaceMismatch));
  const questions = useDiscussionQuestions(workspaceId, discussionId, Boolean(discussion.data && !discussionDenied && !workspaceMismatch));
  const comments = useCommentList(discussionId, undefined, Boolean(discussion.data && !discussionDenied && !workspaceMismatch && discussion.error?.data?.code !== "NOT_FOUND"));
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [proposing, setProposing] = useState(false);
  const proposeButtonRef = useRef<HTMLButtonElement>(null);
  const [threadAccessDenied, setThreadAccessDenied] = useState(false);
  const handleThreadAccessDenied = useCallback(() => setThreadAccessDenied(true), []);
  // Promoting a reply or a selection opens the proposal with its source (signature depth FR-1, FR-2).
  const promotion = usePromotionSource();
  const [openedFor, setOpenedFor] = useState<typeof promotion>(null);
  if (promotion && promotion !== openedFor) {
    setOpenedFor(promotion);
    setProposing(true);
  }
  useEffect(() => {
    if (promotion) requestAnimationFrame(() => document.getElementById("decision-proposal")?.scrollIntoView?.({ block: "start" }));
  }, [promotion]);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const form = useForm<UpdateDiscussionInput>({
    resolver: zodResolver(updateDiscussionInputSchema),
    defaultValues: { discussionId, title: "", body: "" },
    shouldFocusError: true,
  });
  const editBody = useWatch({ control: form.control, name: "body" });
  const uploader = useUploader(workspaceId);
  const [filesProblem, setFilesProblem] = useState<string | null>(null);
  // Who may propose decisions is the workspace's policy (H7 FR-17, FR-19).
  const mayPropose = !useCapabilities(workspaceId).denies("PROPOSE_DECISION");
  const role = workspace.data?.viewerRole;
  const canManageOthers = role === "OWNER" || role === "ADMIN";
  const denied = threadAccessDenied || discussionDenied || comments.error?.data?.code === "FORBIDDEN" || comments.error?.data?.code === "UNAUTHORIZED";
  const missing = workspaceMismatch || workspace.error?.data?.code === "NOT_FOUND" || discussion.error?.data?.code === "NOT_FOUND";
  const canAct = Boolean(user && workspace.data && !workspace.error && !denied && !missing);
  // What this page last showed, so a live deletion or loss of access can be
  // named instead of turning into a generic error.
  const [shown, setShown] = useState<{ title: string; workspaceName?: string } | null>(null);
  const displayed = Boolean(discussion.data && !discussion.isLoading && !denied && !missing);
  if (displayed && discussion.data && (shown?.title !== discussion.data.title || (workspace.data?.name && shown?.workspaceName !== workspace.data.name))) {
    setShown({ title: discussion.data.title, workspaceName: workspace.data?.name ?? shown?.workspaceName });
  }
  const canManage = Boolean(canAct && discussion.data && (discussion.data.author?.id === user?.id || canManageOthers));

  const openEdit = () => {
    if (!discussion.data) return;
    update.reset();
    form.reset({ discussionId, title: discussion.data.title, body: discussion.data.body });
    uploader.reset(discussion.data.attachments);
    setFilesProblem(null);
    setEditing(true);
    requestAnimationFrame(() => form.setFocus("title"));
  };
  const cancelEdit = () => {
    setEditing(false);
    update.reset();
    requestAnimationFrame(() => menuTriggerRef.current?.focus());
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const problem = uploadBlocker(uploader);
    setFilesProblem(problem);
    if (problem) {
      event.preventDefault();
      return;
    }
    void form.handleSubmit(async (values) => {
      try {
        await update.mutateAsync({ ...values, attachmentIds: uploader.attachmentIds });
        setEditing(false);
        requestAnimationFrame(() => menuTriggerRef.current?.focus());
      } catch (error) {
        const code = typeof error === "object" && error !== null && "data" in error
          ? (error as { data?: { code?: string } }).data?.code
          : undefined;
        if (code === "FORBIDDEN" || code === "UNAUTHORIZED" || code === "NOT_FOUND") setEditing(false);
      }
    })(event);
  };
  const toggleProposal = (open: boolean) => {
    setProposing(open);
    if (open) requestAnimationFrame(() => {
      const section = document.getElementById("decision-proposal");
      section?.scrollIntoView?.({ block: "start" });
    });
    else requestAnimationFrame(() => proposeButtonRef.current?.focus());
    // Closing drops a promotion's source from the address.
    if (!open && promotion) router.replace(`/workspace/${workspaceId}/discussions/${discussionId}`, { scroll: false });
  };
  const onDelete = async () => {
    try {
      await remove.mutateAsync({ discussionId });
      router.replace(`/workspace/${workspaceId}/discussions`);
    } catch {
      // The dialog stays open and says what went wrong.
    }
  };

  // Taken away while open, by a live update (live updates FR-16): say what
  // happened in place and keep any unsent reply copyable.
  if (shown && (denied || missing)) {
    const gone = denied
      ? { title: `You no longer have access to ${shown.workspaceName ?? "this workspace"}.`, href: "/workspace", link: "Go to Home" }
      : { title: "This discussion was deleted.", href: `/workspace/${workspaceId}/discussions`, link: "Back to Discussions" };
    return <div className="max-w-[52rem] space-y-6 py-2">
      <div role="alert" className="border-y border-border py-6">
        <p className="type-section-title m-0">{gone.title}</p>
        {/* Without access, nothing cached from the discussion is shown again. */}
        {denied ? null : <p className="mt-1.5 text-text-secondary">&ldquo;{shown.title}&rdquo;</p>}
        <Link href={gone.href} className={`mt-3 ${backLink}`}><ArrowLeft size={16} aria-hidden="true" /> {gone.link}</Link>
      </div>
      <KeptDraft storageKey={draftKey(discussionId)} />
    </div>;
  }
  if (denied) return <div className="max-w-[52rem] py-2"><ErrorState title="Discussion access restricted" description="You may no longer have access to this conversation." /></div>;
  if (discussion.isLoading && !discussion.data) return <DiscussionSkeleton />;
  if (missing || (!discussion.data && !discussion.isLoading)) {
    return <div className="max-w-[52rem] space-y-4 py-2"><ErrorState title={missing ? "Discussion unavailable" : "Could not load discussion"} description={missing ? "This conversation may have been removed." : "Please try again in a moment."} onRetry={missing ? undefined : () => void discussion.refetch()} retrying={discussion.isFetching} /><Link href={`/workspace/${workspaceId}/discussions`} className={backLink}><ArrowLeft size={16} aria-hidden="true" /> Back to discussions</Link></div>;
  }
  if (!discussion.data) return null;

  const author = resolveUserIdentity(discussion.data.author);
  const updatedAt = new Date(discussion.data.updatedAt);
  const updateError = discussionActionError(update.error, "Your changes could not be saved. Please try again.");
  const removeError = discussionActionError(remove.error, "This discussion could not be deleted. Please try again.");

  const replies = panel.data?.replies;
  const files = discussion.data.attachments.length;
  // Open proposals that no message was promoted to stand in the thread at the
  // time they were made; the others stand under their message (CommentList).
  const promoted = new Set(questions.data?.promotions.map((item) => item.decisionId));
  const proposals = questions.data ? panel.data?.decisions.filter((item) => item.status === "PROPOSED" && !promoted.has(item.id)) ?? [] : [];

  return (
    <div className="min-w-0">
      {deleting ? <ActionModal danger title="Delete this discussion?" description="Its comments are deleted too. This cannot be undone." confirmLabel="Delete discussion" busyLabel="Deleting…" busy={remove.isPending} error={removeError} onConfirm={() => void onDelete()} onClose={() => setDeleting(false)} /> : null}
      {canAct ? <TopBarActions>
        {/* On phones Save and Follow sit under the title, so the bar fits. */}
        <span className="hidden items-center gap-[22px] sm:flex">
          <FollowControl workspaceId={workspaceId} discussionId={discussionId} />
          <SaveButton workspaceId={workspaceId} target={{ discussionId }} label="discussion" plain />
        </span>
        {mayPropose || proposing ? <Button ref={proposeButtonRef} variant={proposing ? "secondary" : "primary"} className="sm:ml-3" aria-expanded={proposing} aria-controls="decision-proposal-form" onClick={() => toggleProposal(!proposing)}>{proposing ? "Close proposal" : "Propose decision"}</Button> : null}
        {canManage ? (
          <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
            <Menu.Trigger asChild>
              <button ref={menuTriggerRef} type="button" aria-label="Discussion actions" title="Discussion actions" disabled={remove.isPending || update.isPending} className="grid size-9 shrink-0 place-items-center rounded-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary pointer-coarse:size-11 disabled:opacity-60">
                {remove.isPending ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <Ellipsis size={18} aria-hidden="true" />}
              </button>
            </Menu.Trigger>
            <Portal><Menu.Positioner className="z-50"><Menu.Content unstyled className={`${floatPanelClasses} min-w-48 p-1`}>
              <Menu.Item value="edit" onSelect={openEdit} unstyled className={`${menuItemClasses} cursor-pointer`}><Pencil size={15} aria-hidden="true" /> Edit discussion</Menu.Item>
              <Menu.Item value="delete" onSelect={() => afterMenu(() => { remove.reset(); setDeleting(true); })} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}><Trash2 size={15} aria-hidden="true" /> Delete discussion</Menu.Item>
            </Menu.Content></Menu.Positioner></Portal>
          </Menu.Root>
        ) : null}
      </TopBarActions> : null}

      <header className="canopy-rise">
        <h1 className="type-canopy-title m-0 text-[2.125rem] wrap-anywhere min-[801px]:text-[2.875rem]">{discussion.data.title}</h1>
        <p className="mt-3 text-[1.0625rem] text-text-secondary">
          Opened by {author.label} on <DecisionDay value={discussion.data.createdAt} />{replies !== undefined ? ` · ${replies} ${replies === 1 ? "reply" : "replies"}` : ""}{files ? ` · ${files} ${files === 1 ? "file" : "files"}` : ""}
        </p>
        {canAct ? <div className="mt-2 flex flex-wrap items-center gap-[22px] sm:hidden">
          <FollowControl workspaceId={workspaceId} discussionId={discussionId} />
          <SaveButton workspaceId={workspaceId} target={{ discussionId }} label="discussion" plain />
        </div> : null}
      </header>

      <div className="mt-[34px] grid min-w-0 items-start gap-x-12 gap-y-12 min-[1080px]:grid-cols-[minmax(0,1fr)_306px]">
        <div className="min-w-0">
          {/* The first message of the thread: what the discussion asks. */}
          <article className="canopy-rise border-t border-border pb-4 pt-6">
            <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-1 text-sm leading-[1.6] text-text-secondary">
              <span className="max-w-full truncate text-base font-semibold leading-[1.5] text-text-primary">{author.label}</span>
              <GuestLabel workspaceId={workspaceId} member={discussion.data.author} />
              <CreatedVia via={discussion.data.createdVia} />
              <DecisionDay value={discussion.data.createdAt} />
              {discussion.data.editCount ? <EditedButton target={{ discussionId }} at={updatedAt} /> : null}
            </div>
            {editing && canManage ? (
              <form onSubmit={onSubmit} className="mt-4 space-y-5" noValidate>
                <div>
                  <label htmlFor="edit-discussion-title" className="block text-sm font-semibold text-text-primary">Title</label>
                  <input id="edit-discussion-title" maxLength={120} disabled={update.isPending} aria-invalid={Boolean(form.formState.errors.title)} aria-describedby={form.formState.errors.title ? "edit-discussion-title-error" : undefined} className={`mt-2 min-h-11 ${field} !text-base`} {...form.register("title")} />
                  {form.formState.errors.title ? <p id="edit-discussion-title-error" role="alert" className="mt-1 text-sm text-danger">Use a title between 3 and 120 characters.</p> : null}
                </div>
                <div>
                  <label htmlFor="edit-discussion-body" className="mb-2 block text-sm font-semibold text-text-primary">Context</label>
                  <AttachmentComposer uploader={uploader} disabled={update.isPending}>
                  <MarkdownField>
                  <MentionTextarea workspaceId={workspaceId} registration={form.register("body")} value={editBody ?? ""} onInsert={(value) => form.setValue("body", value, { shouldDirty: true, shouldValidate: true })} id="edit-discussion-body" rows={7} maxLength={5000} disabled={update.isPending} aria-invalid={Boolean(form.formState.errors.body)} aria-describedby={form.formState.errors.body ? "edit-discussion-body-error" : undefined} className={`min-h-36 resize-y ${field} !text-[1.0625rem] leading-[1.5]`} />
                  </MarkdownField>
                  </AttachmentComposer>
                  {filesProblem ? <p role="alert" className="mt-1 text-sm text-danger">{filesProblem}</p> : null}
                  {form.formState.errors.body ? <p id="edit-discussion-body-error" role="alert" className="mt-1 text-sm text-danger">Add context of up to 5,000 characters.</p> : null}
                </div>
                {updateError ? <p role="alert" className="text-sm text-danger">{updateError}</p> : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="primary" disabled={update.isPending || form.formState.isSubmitting}>{update.isPending ? "Saving..." : "Save changes"}</Button>
                  <Button variant="ghost" onClick={cancelEdit} disabled={update.isPending}>Cancel</Button>
                </div>
              </form>
            ) : (
              <>
                <div className="max-w-[66ch] text-[1.0625rem] leading-[1.5] text-text-primary">{discussion.data.body ? <Markdown text={discussion.data.body} /> : <p>This discussion has no content.</p>}<Attachments attachments={discussion.data.attachments} /></div>
                <div className="mt-1.5"><DiscussionReactions workspaceId={workspaceId} discussionId={discussionId} /></div>
              </>
            )}
            {!editing && updateError ? <p role="alert" className="mt-4 text-sm text-danger">{updateError}</p> : null}
            {removeError && !deleting ? <p role="alert" className="mt-4 text-sm text-danger">{removeError}</p> : null}
            {discussion.error && discussion.data ? <p role="alert" className="mt-4 text-sm text-danger">This discussion could not be refreshed.</p> : null}
          </article>

          {canAct ? <section id="decision-proposal" aria-labelledby="decision-proposal-heading" hidden={!proposing} className="canopy-rise mb-8 scroll-mt-24 rounded-sm border border-control-border bg-surface p-5 sm:p-7">
            <h2 id="decision-proposal-heading" className={recordHeading}>Propose a decision</h2>
            <p className="mt-1.5 max-w-[66ch] text-text-secondary">Write down the question, the outcome and why it matters, while this conversation is fresh.</p>
            <div id="decision-proposal-form" className="mt-5">
              <CreateDecisionForm workspaceId={workspaceId} discussionId={discussionId} discussionTitle={discussion.data.title} onCancel={() => toggleProposal(false)} onPrefill={() => toggleProposal(true)} />
            </div>
          </section> : null}

          <OpenQuestions workspaceId={workspaceId} discussionId={discussionId} />
          {canAct ? <PromoteSelectionBar workspaceId={workspaceId} discussionId={discussionId} /> : null}

          <section aria-labelledby="conversation-heading">
            <h2 id="conversation-heading" className="sr-only">Conversation{replies !== undefined ? ` · ${replies} ${replies === 1 ? "reply" : "replies"}` : ""}</h2>
            <CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: user?.id, canAct, canManageOthers }} query={comments} proposals={proposals} onAccessDenied={handleThreadAccessDenied} />
          </section>

          {canAct ? (
            <section id="add-comment" aria-labelledby="add-comment-heading" className="mt-2 scroll-mt-24">
              <h2 id="add-comment-heading" className="sr-only">Add your perspective</h2>
              <CreateCommentForm discussionId={discussionId} workspaceId={workspaceId} />
            </section>
          ) : null}
        </div>

        <DiscussionContext
          workspaceId={workspaceId}
          discussionId={discussionId}
          files={discussion.data.attachments}
          canPropose={canAct && mayPropose && !proposing}
          onPropose={() => toggleProposal(true)}
        />
      </div>
    </div>
  );
}
