"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronDown, CornerDownRight, Ellipsis, LoaderCircle, Pencil, Trash2, Pin, PinOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import type { inferRouterOutputs } from "@trpc/server";

import { updateCommentInputSchema, type UpdateCommentInput } from "@repo/validators/comment";
import { commentActionError } from "@/components/comment/commentErrors";
import { CreateCommentForm } from "@/components/comment/CreateCommentForm";
import { ActionModal } from "@/components/common/ActionModal";
import { MentionTextarea } from "@/components/common/MentionTextarea";
import { MarkdownField } from "@/components/common/MarkdownField";
import { Markdown } from "@/components/common/Markdown";
import { AttachmentComposer } from "@/components/files/AttachmentComposer";
import { Attachments } from "@/components/files/Attachments";
import { uploadBlocker, useUploader } from "@/hooks/useAttachments";
import { ReactionBar } from "@/components/common/ReactionBar";
import { usePinnedReplies, useSetPin } from "@/hooks/usePins";
import { SaveButton } from "@/components/common/SaveButton";
import { useDiscussionReactions } from "@/hooks/useReactions";
import { CreatedVia } from "@/components/integrations/CreatedVia";
import { GuestLabel } from "@/components/common/GuestLabel";
import { useLiveAnnounce } from "@/components/live/LiveProvider";
import { newRepliesLabel, useNewItems, useScrollAnchor, whenShown } from "@/lib/live/useLiveThread";
import { DecisionDay } from "@/components/decision/decisionUI";
import { EditedButton } from "@/components/discussion/EditHistory";
import { ProposalCard } from "@/components/discussion/ProposalCard";
import { useDiscussionQuestions } from "@/hooks/useQuestions";
import { ErrorState } from "@/components/common/StateNotice";
import { useCommentActions, useCommentList } from "@/hooks/useComment";
import type { AppRouter } from "@/server/api/root";
import { resolveUserIdentity } from "@/lib/user-identity";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { Button } from "@/components/ui/Button";
import { afterMenu } from "@/components/ui/RowMenu";
import { StatusPill } from "@/components/ui/Canopy";
import { PromoteMenuItem } from "@/components/comment/PromoteToDecision";
import { CommentSignals, QuestionMenuItems, showComment } from "@/components/comment/QuestionControls";
import { RemindMeItem } from "@/components/scheduling/RemindMeItem";
import { CreateTaskAction } from "@/components/work/delivery/CreateTaskAction";
import { PollCard } from "@/components/poll/PollCard";

type CommentItem = inferRouterOutputs<AppRouter>["comment"]["listByDiscussion"]["items"][number];
type Viewer = { id: string | undefined; canAct: boolean; canManageOthers: boolean };
// Keeps the reader's place in the whole thread, replies to replies included.
type Place = ReturnType<typeof useScrollAnchor>;

// The queries give the newest page first; a thread reads oldest first, with the
// newest just above the reply box (arch redesign FR-28).
const oldestFirst = (pages: Array<{ items: CommentItem[] }> | undefined) => (pages?.flatMap((page) => page.items) ?? []).reverse();

// Loads the page before the oldest reply shown. The button may go with the last
// page, so focus moves to the reply that was under it.
function ShowEarlier({ oldest, query, place }: { oldest: string | undefined; query: ReturnType<typeof useCommentList>; place: Place }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const underRef = useRef(oldest);
  useEffect(() => { underRef.current = oldest; });
  useLayoutEffect(() => {
    const button = buttonRef.current;
    return () => {
      if (!button || document.activeElement !== button) return;
      document.getElementById(`comment-${underRef.current}`)?.querySelector<HTMLElement>("article")?.focus({ preventScroll: true });
    };
  }, []);
  return <button ref={buttonRef} type="button" onClick={() => { if (!query.isFetchingNextPage) void place.hold(oldest, () => query.fetchNextPage()); }} aria-disabled={query.isFetchingNextPage} className={`${tryAgain} aria-disabled:opacity-60`}>
    {query.isFetchingNextPage ? "Loading earlier replies..." : "Show earlier replies"}
  </button>;
}

// The quiet words under a message: save, pin, reply and its thread.
const messageAction = "inline-flex min-h-9 items-center gap-1.5 rounded-sm text-sm text-text-secondary hover:text-text-primary pointer-coarse:min-h-11";
const field = "min-h-28 w-full resize-y rounded-sm border border-control-border bg-surface px-3.5 py-2.5 text-[1.0625rem] leading-[1.5] text-text-primary disabled:opacity-60";
const tryAgain = "min-h-9 text-sm font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11";

function CommentSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="border-t border-border">
      <span className="sr-only">{label}</span>
      {[1, 2, 3].map((item) => (
        <div key={item} aria-hidden="true" className="border-b border-border py-6">
          <span className="block min-w-0 space-y-2.5">
            <span className="block h-3 w-40 animate-pulse rounded-sm bg-surface-active" />
            <span className="block h-4 w-[min(30rem,90%)] animate-pulse rounded-sm bg-surface-subtle" />
            <span className="block h-4 w-[min(23rem,70%)] animate-pulse rounded-sm bg-surface-subtle" />
          </span>
        </div>
      ))}
    </div>
  );
}

function CommentThread({ comment, discussionId, workspaceId, viewer, place, onAccessDenied, after }: { comment: CommentItem; discussionId: string; workspaceId: string; viewer: Viewer; place: Place; onAccessDenied?: () => void; after?: ReactNode }) {
  const { update, remove } = useCommentActions(discussionId, workspaceId);
  // One query for the whole discussion, shared by every reply.
  const reactions = useDiscussionReactions(workspaceId, discussionId);
  const pins = usePinnedReplies(workspaceId, discussionId);
  const setPin = useSetPin(workspaceId, discussionId);
  const pinned = Boolean(pins.data?.items.some((item) => item.commentId === comment.id));
  const pinLimitReached = Boolean(pins.data && pins.data.items.length >= pins.data.max);
  const [showReplies, setShowReplies] = useState(false);
  const [openedReplies, setOpenedReplies] = useState(false);
  const [replying, setReplying] = useState(false);
  const [openedReplyForm, setOpenedReplyForm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [postedReply, setPostedReply] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const replyButtonRef = useRef<HTMLButtonElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const requestedRepliesRef = useRef(false);
  const form = useForm<UpdateCommentInput>({
    resolver: zodResolver(updateCommentInputSchema),
    defaultValues: { commentId: comment.id, body: comment.body },
    shouldFocusError: true,
  });
  const editBody = useWatch({ control: form.control, name: "body" });
  const uploader = useUploader(workspaceId);
  const [editProblem, setEditProblem] = useState<string | null>(null);
  const { setFocus } = form;
  const author = resolveUserIdentity(comment.author);
  const authorName = author.label;
  const canManage = Boolean(viewer.canAct && viewer.id && (comment.author?.id === viewer.id || viewer.canManageOthers));
  const canReply = viewer.canAct && comment.depth < 8;
  const replies = useCommentList(discussionId, comment.id, showReplies && comment.depth < 8);
  // These replies have a query of their own, so the thread is told when it changes.
  const { restore } = place;
  useLayoutEffect(restore, [restore, replies.data]);
  const replyDenied = replies.error?.data?.code === "FORBIDDEN" || replies.error?.data?.code === "UNAUTHORIZED";
  useEffect(() => {
    if (replyDenied) onAccessDenied?.();
  }, [replyDenied, onAccessDenied]);
  const replyItems = replyDenied ? [] : oldestFirst(replies.data?.pages);
  const knownEmptyBranch = Boolean(replies.data && !replyItems.length && !replies.hasNextPage && !replies.error);
  const replyControlLabel = showReplies
    ? replyItems.length ? "Hide replies" : "Close thread"
    : replyItems.length ? "Show replies" : "Check for replies";
  const showReplyBranch = openedReplies && comment.depth < 8 && Boolean(replyItems.length || replies.hasNextPage || replies.isLoading || replies.error);
  useEffect(() => {
    if (!knownEmptyBranch || !requestedRepliesRef.current) return;
    requestedRepliesRef.current = false;
    requestAnimationFrame(() => (replyButtonRef.current ?? articleRef.current)?.focus());
  }, [knownEmptyBranch]);
  // Proposals promoted from this message, while they are open (FR-28).
  const proposals = useDiscussionQuestions(workspaceId, discussionId).data?.promotions.filter((item) => item.commentId === comment.id && item.status === "PROPOSED") ?? [];
  const editError = commentActionError(update.error, "Your changes could not be saved. Please try again.");
  const deleteError = commentActionError(remove.error, "This comment could not be deleted. Please try again.");

  const toggleReplies = () => {
    requestedRepliesRef.current = !showReplies && !replies.data;
    setOpenedReplies(true);
    setShowReplies((value) => !value);
  };
  const openReply = () => {
    setPostedReply(false);
    setOpenedReplies(true);
    setShowReplies(true);
    setOpenedReplyForm(true);
    setReplying(true);
  };
  const closeReply = () => {
    setReplying(false);
    requestAnimationFrame(() => replyButtonRef.current?.focus());
  };
  // The box closes and the new reply stands in its place, with the focus.
  const onReplied = (replyId: string | undefined) => {
    setReplying(false);
    setPostedReply(true);
    setShowReplies(true);
    const show = (posted: HTMLElement | null) => {
      posted?.scrollIntoView?.({ block: "nearest" });
      (posted?.querySelector<HTMLElement>("article") ?? replyButtonRef.current)?.focus({ preventScroll: true });
    };
    // A frame first, so the box has closed and the reply is measured where it stays.
    requestAnimationFrame(() => (replyId ? whenShown(replyId, show) : show(null)));
  };
  const cancelEdit = () => {
    form.reset({ commentId: comment.id, body: comment.body });
    uploader.reset();
    setEditProblem(null);
    update.reset();
    setEditing(false);
    requestAnimationFrame(() => menuTriggerRef.current?.focus());
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const problem = uploadBlocker(uploader)
      ?? (!form.getValues("body").trim() && !uploader.attachmentIds.length ? "Write a reply or attach a file." : null);
    setEditProblem(problem);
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

  return (
    <li className="min-w-0 scroll-mt-24" id={`comment-${comment.id}`} data-live-id={comment.id}>
      <article ref={articleRef} tabIndex={-1} aria-label={`Comment by ${authorName}`} className={`min-w-0 border-t border-border ${comment.depth ? "pb-3 pt-4" : "pb-4 pt-6"}`}>
        <div className="relative min-w-0">
          <div className="min-w-0">
            {/* Room for the menu in the corner; the words below take the full width. */}
            <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline pr-11 gap-x-3.5 gap-y-1 text-sm leading-[1.6] text-text-secondary">
              <span className="max-w-full truncate text-base font-semibold leading-[1.5] text-text-primary">{authorName}</span>
              {/* H7 slots (author): enterprise rows fill their own component's body. */}
              <GuestLabel workspaceId={workspaceId} member={comment.author} />
              {/* /H7 slots */}
              {comment.depth > 0 ? <span>replied</span> : null}
              <CreatedVia via={comment.createdVia} />
              <DecisionDay value={comment.createdAt} />
              {comment.editCount ? <EditedButton target={{ commentId: comment.id }} /> : null}
              {pinned ? <StatusPill tone="attention" className="self-center"><Pin size={12} aria-hidden="true" /> Pinned</StatusPill> : null}
            </div>
            {editing && canManage ? (
              <form onSubmit={onSubmit} className="mt-3 space-y-2.5" noValidate>
                <label htmlFor={`edit-comment-${comment.id}`} className="block text-sm font-semibold text-text-primary">Edit comment</label>
                <AttachmentComposer uploader={uploader} disabled={update.isPending}>
                <MarkdownField>
                <MentionTextarea
                  workspaceId={workspaceId}
                  registration={form.register("body")}
                  value={editBody}
                  onInsert={(value) => form.setValue("body", value, { shouldDirty: true, shouldValidate: true })}
                  id={`edit-comment-${comment.id}`}
                  rows={4}
                  maxLength={5000}
                  disabled={update.isPending}
                  aria-invalid={Boolean(form.formState.errors.body)}
                  aria-describedby={form.formState.errors.body ? `edit-comment-error-${comment.id}` : undefined}
                  className={field}
                />
                </MarkdownField>
                </AttachmentComposer>
                {form.formState.errors.body ? <p id={`edit-comment-error-${comment.id}`} role="alert" className="text-sm text-danger">Write a comment of up to 5,000 characters.</p> : null}
                {editProblem ? <p role="alert" className="text-sm text-danger">{editProblem}</p> : null}
                {editError ? <p role="alert" className="text-sm text-danger">{editError}</p> : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="primary" disabled={update.isPending || form.formState.isSubmitting}>{update.isPending ? "Saving..." : "Save comment"}</Button>
                  <Button variant="ghost" onClick={cancelEdit} disabled={update.isPending}>Cancel</Button>
                </div>
              </form>
            ) : (
              <>
                {comment.body ? <Markdown text={comment.body} className="max-w-[66ch] text-[1.0625rem] leading-[1.5] text-text-primary" /> : null}
                <Attachments attachments={comment.attachments} />
                {/* H2 sections (comment): signature depth rows replace their own placeholder with one line. */}
                <CommentSignals workspaceId={workspaceId} discussionId={discussionId} commentId={comment.id} />
                {/* /H2 sections */}
                {/* H3 slots (comment body): real-time rows replace their own placeholder with one line. */}
                {comment.pollId ? <PollCard workspaceId={workspaceId} pollId={comment.pollId} showQuestion={false} /> : null}
                {/* /H3 slots */}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <ReactionBar workspaceId={workspaceId} discussionId={discussionId} commentId={comment.id} reactions={reactions.data?.comments[comment.id] ?? []} disabled={!reactions.data} />
                  <SaveButton workspaceId={workspaceId} target={{ commentId: comment.id }} label="reply" compact />
                  {pins.data?.canPin ? (
                    <button type="button" onClick={() => setPin.mutate({ workspaceId, commentId: comment.id, pinned: !pinned })} disabled={setPin.isPending || (!pinned && pinLimitReached)} aria-pressed={pinned} title={!pinned && pinLimitReached ? `At most ${pins.data.max} replies can be pinned` : undefined} className={`${messageAction} disabled:opacity-50`}>
                      {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />} {pinned ? "Unpin" : "Pin"}
                    </button>
                  ) : null}
                  {canReply ? (
                    <button ref={replyButtonRef} type="button" onClick={replying ? closeReply : openReply} aria-expanded={replying} aria-controls={`reply-form-${comment.id}`} className={`${messageAction} font-semibold !text-brand-link`}>
                      <CornerDownRight size={14} aria-hidden="true" /> {replying ? "Cancel reply" : "Reply"}
                    </button>
                  ) : null}
                  {comment.depth < 8 && !knownEmptyBranch ? (
                    <button type="button" onClick={toggleReplies} disabled={replies.isLoading && !replies.data} aria-expanded={showReplies} aria-controls={openedReplies ? `replies-${comment.id}` : undefined} className={`${messageAction} disabled:opacity-60`}>
                      <ChevronDown size={14} className={`transition-transform motion-reduce:transition-none ${showReplies ? "rotate-180" : ""}`} aria-hidden="true" />
                      {replies.isLoading && !replies.data ? "Checking replies..." : replyControlLabel}
                    </button>
                  ) : null}
                </div>
                {knownEmptyBranch && showReplies ? <span role="status" className="sr-only">No replies yet.</span> : null}
              </>
            )}
            {!editing && editError ? <p role="alert" className="mt-2 text-sm text-danger">{editError}</p> : null}
            {deleteError && !deleting ? <p role="alert" className="mt-2 text-sm text-danger">{deleteError}</p> : null}
            {postedReply ? <p role="status" className="mt-2 text-sm font-semibold text-success">Reply posted in this thread.</p> : null}
          </div>
          {/* Every member who can act may promote a reply (signature depth FR-1); editing and deleting stay with its author or a manager. */}
          {viewer.canAct && viewer.id && !editing ? (
            <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
              <Menu.Trigger asChild>
                <button ref={menuTriggerRef} type="button" aria-label={`Actions for comment by ${authorName}`} title="Comment actions" disabled={remove.isPending} className="absolute -top-1.5 right-0 grid size-9 shrink-0 pointer-coarse:-top-3.5 place-items-center rounded-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary pointer-coarse:size-11 disabled:opacity-60">
                  {remove.isPending ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <Ellipsis size={18} aria-hidden="true" />}
                </button>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner className="z-50">
                  <Menu.Content unstyled className={`${floatPanelClasses} min-w-44 p-1`}>
                    {/* H2 menu items: signature depth rows replace their own placeholder with one line. The menu shows
                        only to the author or a manager today; row 3 widens that for Promote and Mark as answer. */}
                    <PromoteMenuItem workspaceId={workspaceId} discussionId={discussionId} commentId={comment.id} /><QuestionMenuItems workspaceId={workspaceId} discussionId={discussionId} comment={{ id: comment.id, authorId: comment.author?.id, parentCommentId: comment.parentCommentId }} viewer={viewer} />
                    {/* /H2 menu items */}
                    {/* H3 slots (comment menu): real-time rows replace their own placeholder with one line. */}
                    <RemindMeItem workspaceId={workspaceId} target={{ commentId: comment.id }} variant="menu" />
                    {/* /H3 slots */}
                    {/* H5 slots (comment menu): work rows fill their own component's body. */}
                    <CreateTaskAction workspaceId={workspaceId} source={{ kind: "COMMENT", id: comment.id }} text={comment.body} variant="menu" discussionId={discussionId} />
                    {/* /H5 slots */}
                    {canManage ? <>
                    <Menu.Item value="edit" onSelect={() => { update.reset(); form.reset({ commentId: comment.id, body: comment.body }); uploader.reset(comment.attachments); setEditProblem(null); setEditing(true); requestAnimationFrame(() => setFocus("body")); }} unstyled className={`${menuItemClasses} cursor-pointer`}>
                      <Pencil size={15} aria-hidden="true" /> Edit comment
                    </Menu.Item>
                    <Menu.Item value="delete" onSelect={() => afterMenu(() => { remove.reset(); setDeleting(true); })} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}>
                      <Trash2 size={15} aria-hidden="true" /> Delete comment
                    </Menu.Item>
                    </> : null}
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          ) : null}
        </div>
      </article>

      {deleting ? <ActionModal danger title="Delete this comment?" description="Its replies are deleted too. This cannot be undone." confirmLabel="Delete comment" busyLabel="Deleting…" busy={remove.isPending} error={deleteError} onConfirm={() => remove.mutate({ commentId: comment.id }, { onSuccess: () => setDeleting(false) })} onClose={() => setDeleting(false)} /> : null}
      {proposals.map((item) => <ProposalCard key={item.decisionId} workspaceId={workspaceId} decision={{ id: item.decisionId, question: item.question }} fromMessage />)}

      {showReplyBranch ? (
        <div id={`replies-${comment.id}`} hidden={!showReplies} className={`thread-reveal ${comment.depth < 2 ? "border-l border-border pl-4 sm:pl-6" : "border-l border-border pl-1.5 sm:pl-2"}`}>
          {replies.isLoading && !replies.data ? <p role="status" className="flex items-center gap-2 py-3 text-sm text-text-secondary"><LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> Checking this thread...</p> : null}
          {replyDenied ? <ErrorState title="Replies unavailable" description="You may no longer have access to this conversation." /> : null}
          {replies.error && !replyDenied && !replies.data ? (
            <div className="space-y-2 py-3">
              <ErrorState title="Could not load replies" description="The thread is temporarily unavailable." />
              <button type="button" onClick={() => void replies.refetch()} className={tryAgain}>Try again</button>
            </div>
          ) : null}
          {replies.error && replies.data && !replyDenied ? <div className="py-2"><ErrorState title="Could not refresh replies" description="Replies already loaded remain available." onRetry={() => void (replies.isFetchNextPageError ? replies.fetchNextPage() : replies.refetch())} retrying={replies.isFetching} /></div> : null}
          {replies.hasNextPage && !replyDenied && !replies.isFetchNextPageError ? <div className="py-1"><ShowEarlier oldest={replyItems[0]?.id} query={replies} place={place} /></div> : null}
          {replyItems.length ? <ul>{replyItems.map((reply) => <CommentThread key={reply.id} comment={reply} discussionId={discussionId} workspaceId={workspaceId} viewer={viewer} place={place} onAccessDenied={onAccessDenied} />)}</ul> : null}
        </div>
      ) : null}

      {/* Under the replies it joins. */}
      {openedReplyForm && viewer.canAct ? (
        <div id={`reply-form-${comment.id}`} hidden={!replying} className="thread-reveal mb-6 mt-3">
          <p className="type-canopy-label mb-2.5">Replying to {authorName}</p>
          <CreateCommentForm discussionId={discussionId} workspaceId={workspaceId} parentCommentId={comment.id} active={replying} onCancel={closeReply} onCreated={onReplied} />
        </div>
      ) : null}

      {after}
    </li>
  );
}

export function CommentList({ discussionId, workspaceId, viewer, query, proposals = [], onAccessDenied }: {
  discussionId: string;
  workspaceId: string;
  viewer: Viewer;
  query: ReturnType<typeof useCommentList>;
  // Open proposals that no message was promoted to; each stands at its own time.
  proposals?: Array<{ id: string; question: string; createdAt: Date | string }>;
  onAccessDenied?: () => void;
}) {
  // Live updates (FR-14, FR-15, FR-20): keep the reader's place, count new
  // replies out of sight, and announce replies from others.
  const listRef = useRef<HTMLDivElement>(null);
  const announce = useLiveAnnounce();
  const liveItems = (query.data?.pages.flatMap((page) => page.items) ?? []).map((item) => ({
    id: item.id, from: resolveUserIdentity(item.author).label, own: Boolean(viewer.id && item.author?.id === viewer.id),
  }));
  const place = useScrollAnchor(listRef, query.data);
  const { unseen, jump } = useNewItems(listRef, liveItems, Boolean(query.data), (arrived) => {
    for (const item of arrived) announce({ group: "reply", from: item.from });
  });
  // A link to one reply arrives before the replies do (emails, saved, reminders).
  const ready = Boolean(query.data);
  useEffect(() => {
    const id = /^#comment-([\w-]+)$/.exec(window.location.hash)?.[1];
    if (!ready || !id) return;
    const frame = requestAnimationFrame(() => showComment(id));
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  const denied = query.error?.data?.code === "FORBIDDEN" || query.error?.data?.code === "UNAUTHORIZED";
  if (denied) return <ErrorState title="Conversation access restricted" description="You may no longer have access to these comments." />;
  if (query.isLoading && !query.data) return <CommentSkeleton label="Loading comments" />;
  if (query.error && !query.data) {
    return <div className="space-y-2"><ErrorState title="Could not load comments" description="The conversation is temporarily unavailable." /><button type="button" onClick={() => void query.refetch()} className={tryAgain}>Try again</button></div>;
  }

  const items = oldestFirst(query.data?.pages);
  const cardsAfter = (index: number) => proposals
    .filter((item) => items.findLastIndex((reply) => new Date(reply.createdAt) <= new Date(item.createdAt)) === index)
    .map((item) => <ProposalCard key={item.id} workspaceId={workspaceId} decision={item} />);
  return (
    <div ref={listRef} className="[overflow-anchor:none]">
      {query.error && query.data ? <div className="mb-3"><ErrorState title="Could not refresh comments" description="Comments already loaded remain available." onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} retrying={query.isFetching} /></div> : null}
      {!items.length && !query.error ? (
        <div className="border-t border-border py-6">
          <p className="type-card-title m-0">The conversation starts here.</p>
          <p className="mt-1 text-text-secondary">Add the first response below.</p>
        </div>
      ) : null}
      {query.hasNextPage && !query.isFetchNextPageError ? <div className="border-t border-border py-2"><ShowEarlier oldest={items[0]?.id} query={query} place={place} /></div> : null}
      {cardsAfter(-1)}
      {items.length ? <ul aria-label="Replies" className="canopy-stagger flex flex-col">{items.map((comment, index) => <CommentThread key={comment.id} comment={comment} discussionId={discussionId} workspaceId={workspaceId} viewer={viewer} place={place} onAccessDenied={onAccessDenied} after={cardsAfter(index)} />)}</ul> : null}
      {unseen.length ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center">
          <button type="button" onClick={jump} className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-sm bg-brand-action px-4 text-sm font-semibold text-on-brand-action shadow-float">
            <ChevronDown size={16} aria-hidden="true" />{newRepliesLabel(unseen)}
          </button>
        </div>
      ) : null}
    </div>
  );
}
