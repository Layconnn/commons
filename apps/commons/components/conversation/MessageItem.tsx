"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ArrowRightLeft, CircleDot, CornerUpLeft, Ellipsis, GitPullRequestArrow, Link2, MailWarning, Pencil, SmilePlus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import type { ConversationKind } from "@repo/validators/conversation";
import { MESSAGE_MAX, type MessageItem as MessageData, type SystemMetadata } from "@repo/validators/message";
import { Markdown } from "@/components/common/Markdown";
import { GuestLabel } from "@/components/common/GuestLabel";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Attachments } from "@/components/files/Attachments";
import { menuItemClasses, floatPanelClasses } from "@/components/ui/overlay";
import { useConversationStore } from "@/hooks/useConversation";
import { trpc } from "@/lib/trpc/api-client";
import { resolveUserIdentity } from "@/lib/user-identity";
import { PollCard } from "@/components/poll/PollCard";
import { RemindMeItem } from "@/components/scheduling/RemindMeItem";
import { CreateTaskAction } from "@/components/work/delivery/CreateTaskAction";
import { EditedMessageButton } from "./MessageHistory";
import { messagePromoteHref } from "./MessagePromotion";
import { MessageReactions, ReactionPicker, useReactToMessage } from "./MessageReactions";
import { MoveToDiscussionDialog } from "./MoveToDiscussionDialog";
import { QuoteBlock } from "./QuoteBlock";
import { DraftDecisionAction } from "@/components/intelligence/draft/DraftDecisionAction";

// One message (F5, FR-18 to FR-22): author, time, Markdown body, "(edited)",
// quote, files, reactions and its menu (hover, focus or long-press): React,
// Reply, Copy link, Promote to decision, Move to a discussion, Remind me,
// Mark unread, Edit and Delete. System lines render as one quiet line.
export type MessageItemProps = {
  workspaceId: string;
  conversationKind: ConversationKind;
  message: MessageData;
  // Shares the header of the message above (same author within 5 minutes).
  grouped: boolean;
  viewerId: string;
  canManage: boolean;
  // The viewer is in the conversation (promote, move, mark unread), and it is
  // open for posting (react, reply, edit).
  participant?: boolean;
  canPost?: boolean;
  highlighted?: boolean;
  onOpenMessage?: (messageId: string) => void;
};

const timeOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
const fullDateOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
const LONG_PRESS_MS = 500;

const isChannel = (kind: ConversationKind) => kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";
const iconButton = "grid size-8 place-items-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring";
const inlineLink = "font-semibold text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

// "Ada joined." and the other system lines, worded by the server (FRD, States and copy).
function SystemLine({ workspaceId, message }: { workspaceId: string; message: MessageData }) {
  const metadata = message.metadata && "action" in message.metadata ? message.metadata as SystemMetadata : null;
  return <div className="flex min-w-0 items-start gap-2 py-1 pl-[3.25rem] pr-2 text-[0.8125rem] leading-5 text-text-muted sm:pl-[3.75rem]">
    <CircleDot size={12} aria-hidden="true" className="mt-1 shrink-0" />
    <p className="m-0 min-w-0 wrap-anywhere">
      {message.body}
      {metadata?.action === "discussion_started" && metadata.discussionId ? <> <Link href={`/workspace/${workspaceId}/discussions/${metadata.discussionId}`} className={inlineLink}>Open discussion</Link></> : null}
      {metadata?.action === "decision_proposed" && metadata.decisionId ? <> <Link href={`/workspace/${workspaceId}/decisions/${metadata.decisionId}`} className={inlineLink}>Open decision</Link></> : null}
      <span> · <time dateTime={new Date(message.createdAt).toISOString()} title={fullDateOf(message.createdAt)}>{timeOf(message.createdAt)}</time></span>
    </p>
  </div>;
}

export function MessageItem({ workspaceId, conversationKind, message, grouped, viewerId, canManage, participant = false, canPost = false, highlighted = false, onOpenMessage }: MessageItemProps) {
  const store = useConversationStore();
  // A guest reads, posts, reacts and edits; the rest leads into the workspace (H7 FR-20).
  const guest = useViewerIsGuest();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [moving, setMoving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const editing = store?.editingId === message.id;
  const remember = (item: MessageData) => store?.remember([item]);
  const edit = trpc.message.edit.useMutation({ onSuccess: (item) => { remember(item); store?.setEditingId(null); } });
  const remove = trpc.message.delete.useMutation({ onSuccess: () => remember({ ...message, body: "", attachments: [], reactions: [], deletedAt: new Date() }) });
  const markUnread = trpc.conversation.markUnread.useMutation({ onSuccess: () => store?.holdReading() });
  const react = useReactToMessage((reactions) => remember({ ...message, reactions }));

  // Editing starts from the current text.
  const [editingShown, setEditingShown] = useState(false);
  if (editing !== editingShown) {
    setEditingShown(editing);
    if (editing) setDraft(message.body);
  }
  useEffect(() => {
    if (!editing) return;
    edit.reset();
    requestAnimationFrame(() => {
      const field = editRef.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    });
    // Only when editing starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  useEffect(() => () => clearTimeout(press.current), []);

  if (message.kind === "SYSTEM") return <SystemLine workspaceId={workspaceId} message={message} />;

  const own = Boolean(message.author.id && message.author.id === viewerId);
  const deleted = Boolean(message.deletedAt);
  const author = resolveUserIdentity({ name: message.author.label, avatarKey: message.author.avatarKey });
  const canEdit = own && canPost && !deleted && (message.kind === "USER" || message.kind === "ME");
  const canDelete = !deleted && (own || (canManage && isChannel(conversationKind)));
  const canAct = !deleted && !guest && (participant || canManage);
  const link = () => `${window.location.origin}/workspace/${workspaceId}/c/${message.conversationId}?m=${message.id}`;

  const saveEdit = () => {
    if (!draft.trim() || edit.isPending) return;
    edit.mutate({ workspaceId, messageId: message.id, body: draft });
  };
  const onEditKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") { event.preventDefault(); store?.setEditingId(null); }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); saveEdit(); }
  };
  const following = () => {
    const all = store?.messages ?? [];
    const index = all.findIndex((item) => item.id === message.id);
    return index >= 0 ? all.slice(index + 1) : [];
  };

  return <article
    aria-label={`Message from ${message.author.label} at ${timeOf(message.createdAt)}`}
    id={`message-${message.id}`}
    tabIndex={-1}
    onTouchStart={() => { clearTimeout(press.current); press.current = setTimeout(() => setMenuOpen(true), LONG_PRESS_MS); }}
    onTouchEnd={() => clearTimeout(press.current)}
    onTouchMove={() => clearTimeout(press.current)}
    className={`group relative flex min-w-0 gap-3 rounded-lg px-2 transition-colors duration-500 focus-visible:outline-2 focus-visible:outline-focus-ring motion-reduce:transition-none sm:gap-3.5 ${grouped ? "py-0.5" : "mt-2 pb-0.5 pt-1.5"} ${highlighted ? "bg-attention-soft" : "hover:bg-surface-hover focus-within:bg-surface-hover"}`}
  >
    <div className="w-9 shrink-0 sm:w-10">
      {grouped
        ? <time dateTime={new Date(message.createdAt).toISOString()} title={fullDateOf(message.createdAt)} className="block pt-1 text-right text-[0.6875rem] leading-5 text-text-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">{timeOf(message.createdAt)}</time>
        : <UserAvatar name={author.avatarName} photo={author.photo} className="size-9 sm:size-10" />}
    </div>
    <div className="min-w-0 flex-1">
      {grouped ? null : <p className="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm leading-6">
        <span className="font-semibold text-text-primary wrap-anywhere">{message.author.label}</span>
        {/* H7 slots (author): enterprise rows fill their own component's body. */}
        <GuestLabel workspaceId={workspaceId} member={message.author} />
        {/* /H7 slots */}
        <time dateTime={new Date(message.createdAt).toISOString()} title={fullDateOf(message.createdAt)} className="text-xs text-text-muted">{timeOf(message.createdAt)}</time>
      </p>}
      {message.replyTo ? <QuoteBlock quote={message.replyTo} onOpen={onOpenMessage} /> : null}
      {deleted
        ? <p className="m-0 text-sm italic leading-6 text-text-muted">This message was deleted.</p>
        : editing
          ? <div className="mt-1 space-y-2">
            <label htmlFor={`edit-${message.id}`} className="sr-only">Edit message</label>
            <textarea id={`edit-${message.id}`} ref={editRef} value={draft} maxLength={MESSAGE_MAX} rows={Math.min(8, Math.max(2, draft.split("\n").length))} onChange={(event) => setDraft(event.target.value)} onKeyDown={onEditKey} disabled={edit.isPending} className="w-full resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary !outline-none focus-visible:border-brand-link focus-visible:ring-2 focus-visible:ring-focus-ring" />
            {edit.error ? <p role="alert" className="m-0 text-sm text-danger">{edit.error.data?.code === "BAD_REQUEST" || edit.error.data?.code === "FORBIDDEN" || edit.error.data?.code === "CONFLICT" ? edit.error.message : "Your changes could not be saved. Please try again."}</p> : null}
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <button type="button" onClick={saveEdit} disabled={edit.isPending || !draft.trim()} className="min-h-8 rounded-lg bg-brand-action px-3 font-semibold text-on-brand-action hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">{edit.isPending ? "Saving..." : "Save"}</button>
              <button type="button" onClick={() => store?.setEditingId(null)} disabled={edit.isPending} className="min-h-8 rounded-lg px-3 font-semibold text-text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Cancel</button>
              <span className="max-sm:hidden">Enter to save · Esc to cancel</span>
            </div>
          </div>
          : <>
            {message.body ? <div data-message-body={message.id} className={`min-w-0 text-[0.9375rem] leading-6 text-text-primary wrap-anywhere ${message.kind === "ME" ? "italic" : ""}`}>
              {message.kind === "ME" ? <span className="mr-1 font-semibold not-italic">{message.author.label}</span> : null}
              <Markdown text={message.body} />
            </div> : null}
            {message.editedAt ? <EditedMessageButton workspaceId={workspaceId} messageId={message.id} /> : null}
          </>}
      {deleted ? null : <>
        {/* H3 slots (message body): real-time rows replace their own placeholder with one line. */}
        {message.pollId ? <PollCard workspaceId={workspaceId} pollId={message.pollId} privateSource={conversationKind !== "PUBLIC_CHANNEL"} /> : null}
        {/* /H3 slots */}
        {message.kind === "DECISION" && message.metadata && "decisionId" in message.metadata && message.metadata.decisionId ? <Link href={`/workspace/${workspaceId}/decisions/${message.metadata.decisionId}`} className={`mt-1 inline-flex min-h-9 items-center gap-1.5 text-sm ${inlineLink}`}><GitPullRequestArrow size={14} aria-hidden="true" /> Open decision</Link> : null}
        <Attachments attachments={message.attachments} />
        {message.promotedDecision ? <p className="m-0 mt-1.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-0.5 text-xs text-text-secondary">
          <GitPullRequestArrow size={12} aria-hidden="true" /> Promoted to a decision · <Link href={`/workspace/${workspaceId}/decisions/${message.promotedDecision.id}`} className={`wrap-anywhere ${inlineLink}`}>{message.promotedDecision.question}</Link>
        </p> : null}
        <MessageReactions workspaceId={workspaceId} messageId={message.id} reactions={message.reactions} canReact={canPost} onChange={(reactions) => remember({ ...message, reactions })} />
      </>}
      {copied ? <p role="status" className="m-0 text-xs text-text-muted">Link copied.</p> : null}
      {remove.error ? <p role="alert" className="m-0 text-sm text-danger">This message could not be deleted. Please try again.</p> : null}
      {markUnread.error ? <p role="alert" className="m-0 text-sm text-danger">Could not mark this as unread. Please try again.</p> : null}
    </div>

    {deleted || editing ? null : <div className={`absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-lg border border-border-subtle bg-surface p-0.5 shadow-sm ${menuOpen || picking ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100"}`}>
      {canPost ? <button type="button" onClick={() => setPicking((open) => !open)} aria-label="Add reaction" title="Add reaction" aria-expanded={picking} className={iconButton}><SmilePlus size={16} aria-hidden="true" /></button> : null}
      {canPost && store ? <button type="button" onClick={() => store.setReplyTo(message)} aria-label={`Reply to ${message.author.label}`} title="Reply" className={iconButton}><CornerUpLeft size={16} aria-hidden="true" /></button> : null}
      <Menu.Root open={menuOpen} onOpenChange={(details) => setMenuOpen(details.open)} positioning={{ placement: "bottom-end", strategy: "fixed" }}>
        <Menu.Trigger asChild>
          <button type="button" aria-label={`Actions for message from ${message.author.label}`} title="More actions" className={iconButton}><Ellipsis size={16} aria-hidden="true" /></button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner className="z-50">
            <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
              {canPost ? <Menu.Item value="react" onSelect={() => setPicking(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><SmilePlus size={15} aria-hidden="true" /> Add reaction</Menu.Item> : null}
              {canPost && store ? <Menu.Item value="reply" onSelect={() => store.setReplyTo(message)} unstyled className={`${menuItemClasses} cursor-pointer`}><CornerUpLeft size={15} aria-hidden="true" /> Reply</Menu.Item> : null}
              <Menu.Item value="copy" onSelect={() => { void navigator.clipboard?.writeText(link()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => undefined); }} unstyled className={`${menuItemClasses} cursor-pointer`}><Link2 size={15} aria-hidden="true" /> Copy link</Menu.Item>
              {canAct ? <Menu.Item value="promote" onSelect={() => router.push(messagePromoteHref(workspaceId, message.conversationId, message.id), { scroll: false })} unstyled className={`${menuItemClasses} cursor-pointer`}><GitPullRequestArrow size={15} aria-hidden="true" /> Promote to decision</Menu.Item> : null}
              {canAct && store ? <Menu.Item value="move" onSelect={() => setMoving(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><ArrowRightLeft size={15} aria-hidden="true" /> Move to a discussion</Menu.Item> : null}
              {guest ? null : <>
              {/* H3 slots (message menu): real-time rows replace their own placeholder with one line. */}
              <RemindMeItem workspaceId={workspaceId} target={{ messageId: message.id }} variant="menu" />
              {/* /H3 slots */}
              {/* H5 slots (message menu): work rows fill their own component's body. */}
              <CreateTaskAction workspaceId={workspaceId} source={{ kind: "MESSAGE", id: message.id }} text={message.body} variant="menu" />
              {/* /H5 slots */}
              {/* H6 slots (message menu): intelligence rows fill their own component's body. */}
              <DraftDecisionAction workspaceId={workspaceId} source={{ kind: "message", id: message.id }} variant="menu" />
              {/* /H6 slots */}
              </>}
              {participant ? <Menu.Item value="unread" onSelect={() => markUnread.mutate({ workspaceId, conversationId: message.conversationId, messageId: message.id })} unstyled className={`${menuItemClasses} cursor-pointer`}><MailWarning size={15} aria-hidden="true" /> Mark unread</Menu.Item> : null}
              {canEdit && store ? <Menu.Item value="edit" onSelect={() => store.setEditingId(message.id)} unstyled className={`${menuItemClasses} cursor-pointer`}><Pencil size={15} aria-hidden="true" /> Edit message</Menu.Item> : null}
              {canDelete ? <Menu.Item value="delete" onSelect={() => { if (window.confirm("Delete this message? Its text and files are removed for everyone.")) remove.mutate({ workspaceId, messageId: message.id }); }} unstyled className={`${menuItemClasses} cursor-pointer !text-danger`}><Trash2 size={15} aria-hidden="true" /> Delete message</Menu.Item> : null}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </div>}
    {picking ? <ReactionPicker className="absolute right-2 top-6" reactions={message.reactions} onPick={(emoji) => { react.mutate({ workspaceId, messageId: message.id, emoji }); setPicking(false); }} onClose={() => setPicking(false)} /> : null}
    {moving ? <MoveToDiscussionDialog workspaceId={workspaceId} message={message} following={following()} isPrivate={conversationKind !== "PUBLIC_CHANNEL"} onClose={() => setMoving(false)} /> : null}
  </article>;
}
