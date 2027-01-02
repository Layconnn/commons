"use client";

import { ArrowUpRight, BellRing, Bell, Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";

import { updateDiscussionInputSchema } from "@repo/validators/discussion";
import type { AppRouter } from "@/server/api/root";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ActionModal } from "@/components/common/ActionModal";
import { LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { useSaveAction } from "@/components/common/useSaveAction";
import { UserAvatar } from "@/components/common/UserAvatar";
import { DecisionDay, DecisionStatus } from "@/components/decision/decisionUI";
import { discussionActionError } from "@/components/discussion/discussionErrors";
import { RemindMeDialog } from "@/components/scheduling/RemindMeItem";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useDiscussionActions } from "@/hooks/useDiscussion";
import { useDiscussionFollow } from "@/hooks/useFollow";
import { resolveUserIdentity } from "@/lib/user-identity";

export type DiscussionSummary =
  inferRouterOutputs<AppRouter>["discussion"]["listByWorkspace"]["items"][number];

type Kind = "follow" | "remind" | "edit" | "delete";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// A workspace's discussions, one row each: who opened it, the decision it led
// to, and what happened since. Everything the discussion's own page lets this
// person do is in its menu. canManage: its author, or a workspace manager.
export function DiscussionTable({ workspaceId, label, discussions, canManage }: {
  workspaceId: string;
  label: string;
  discussions: DiscussionSummary[];
  canManage: (discussion: DiscussionSummary) => boolean;
}) {
  const { saveAction, saveDialog } = useSaveAction(workspaceId);
  const { say, copyAction, notice } = useListNotice();
  const [dialog, setDialog] = useState<{ kind: Kind; id: string } | null>(null);
  // Follows the list, so a discussion deleted elsewhere closes its dialog, and
  // so does losing the right to change it.
  const current = dialog ? discussions.find((item) => item.id === dialog.id) : undefined;
  const close = () => setDialog(null);
  const done = (text: string) => { close(); say(text); };
  const href = (item: DiscussionSummary) => `/workspace/${workspaceId}/discussions/${item.id}`;

  return <>
    <DataTable
      label={label}
      rows={discussions}
      rowKey={(item) => item.id}
      rowName={(item) => item.title}
      rowProps={(item) => ({ "data-live-id": item.id })}
      columns={[
        { key: "title", header: "Discussion", cell: (item) => {
          const author = resolveUserIdentity(item.author);
          return <RowTitle icon={<span data-wide=""><UserAvatar name={author.avatarName} photo={author.photo} className="size-8" /></span>}><RowLink href={href(item)}>{item.title}</RowLink></RowTitle>;
        } },
        { key: "decision", header: "Decision", width: "w-24 @min-[30rem]:w-28", cell: (item) => item.decision ? <DecisionStatus status={item.decision.status} /> : "None yet" },
        { key: "replies", header: "Replies", width: "w-20", from: "md", align: "right", cell: (item) => item.replies },
        { key: "last", header: "Last reply", width: "w-36", from: "lg", cell: (item) => item.lastReplyAt ? <time dateTime={new Date(item.lastReplyAt).toISOString()}>{timeAgo(item.lastReplyAt)}</time> : "No replies yet" },
        { key: "by", header: "Started by", width: "w-36", from: "xl", cell: (item) => resolveUserIdentity(item.author).label },
        { key: "opened", header: "Opened", width: "w-40", from: "2xl", cell: (item) => <DecisionDay value={item.createdAt} /> },
        { key: "people", header: "Who replied", from: "details", cell: (item) => item.participants.map((person) => resolveUserIdentity(person).label).join(", ") || "Nobody yet" },
        { key: "files", header: "Files", from: "details", cell: (item) => item.files ? plural(item.files, "file") : "None" },
      ]}
      button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: href(item) })}
      actions={(item) => {
        const open = (kind: Kind) => () => setDialog({ kind, id: item.id });
        return [
          copyAction(href(item)),
          ...saveAction({ discussionId: item.id }, item.title),
          { key: "follow", label: "Notifications", icon: Bell, onSelect: open("follow") },
          { key: "remind", label: "Remind me", icon: BellRing, onSelect: open("remind") },
          ...(canManage(item) ? [
            { key: "edit", label: "Edit title", icon: Pencil, onSelect: open("edit") },
            { key: "delete", label: "Delete discussion", icon: Trash2, danger: true, onSelect: open("delete") },
          ] : []),
        ];
      }}
    />
    {current && dialog?.kind === "follow" ? <FollowDialog workspaceId={workspaceId} discussion={current} onClose={close} onDone={() => done("Notifications changed.")} /> : null}
    {current && dialog?.kind === "remind" ? <RemindMeDialog workspaceId={workspaceId} target={{ discussionId: current.id }} onClose={close} /> : null}
    {current && dialog?.kind === "edit" && canManage(current) ? <EditTitleDialog workspaceId={workspaceId} discussion={current} onClose={close} /> : null}
    {current && dialog?.kind === "delete" && canManage(current) ? <DeleteDialog workspaceId={workspaceId} discussion={current} onClose={close} onDone={() => done("Discussion deleted.")} /> : null}
    {saveDialog}
    {notice}
  </>;
}

type DialogProps = { workspaceId: string; discussion: DiscussionSummary; onClose: () => void };

type Follow = "FOLLOWING" | "MUTED" | "NONE";
const FOLLOWS: Array<{ value: Follow; label: string; help: string }> = [
  { value: "FOLLOWING", label: "Follow", help: "New replies notify you." },
  { value: "MUTED", label: "Mute", help: "Only mentions notify you." },
  { value: "NONE", label: "Don’t follow", help: "Replies don’t notify you until you reply or follow." },
];

// Follow, mute or unfollow, as on the discussion itself (FollowControl).
function FollowDialog({ workspaceId, discussion, onClose, onDone }: DialogProps & { onDone: () => void }) {
  const { follow, set } = useDiscussionFollow(workspaceId, discussion.id);
  const name = useId();
  const [picked, setPicked] = useState<Follow | null>(null);
  const status: Follow = follow.data?.status ?? "NONE";
  const choice = picked ?? status;
  return <ActionModal title="Notifications" description={`What you hear about “${discussion.title}”.`} confirmLabel="Save" busy={set.isPending} disabled={!follow.data}
    error={set.error ? "Could not change notifications. Try again." : follow.error ? "Could not load your notifications. Close this and try again." : null} onClose={onClose}
    onConfirm={() => { if (choice === status) onClose(); else set.mutate({ workspaceId, discussionId: discussion.id, status: choice }, { onSuccess: onDone }); }}>
    {follow.data ? <fieldset className="m-0 space-y-1 border-0 p-0">
      <legend className="sr-only">Notifications for this discussion</legend>
      {FOLLOWS.map((option) => <label key={option.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm px-2 py-2 hover:bg-surface-hover">
        <input type="radio" name={name} value={option.value} checked={choice === option.value} onChange={() => setPicked(option.value)} className="mt-1 size-4 accent-[var(--color-brand-action)]" />
        <span><span className="block text-sm font-semibold text-text-primary">{option.label}</span><span className="block text-sm text-text-secondary">{option.help}</span></span>
      </label>)}
    </fieldset> : follow.error ? <span /> : <LoadingState label="Loading…" />}
  </ActionModal>;
}

function EditTitleDialog({ workspaceId, discussion, onClose }: DialogProps) {
  const { update } = useDiscussionActions(workspaceId);
  const fieldId = useId();
  const [title, setTitle] = useState(discussion.title);
  const [invalid, setInvalid] = useState(false);
  const submit = async () => {
    const parsed = updateDiscussionInputSchema.safeParse({ discussionId: discussion.id, title });
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    try { await update.mutateAsync(parsed.data); onClose(); } catch { /* The error stays in the dialog, with the words. */ }
  };
  return <ActionModal title="Edit title" confirmLabel="Save title" busy={update.isPending} onClose={onClose} onConfirm={() => void submit()}
    error={invalid ? "Please add a clear title within the allowed length." : discussionActionError(update.error, "Your changes could not be saved. Please try again.")}>
    <label htmlFor={fieldId} className="block text-sm font-medium text-text-primary">Title</label>
    <input id={fieldId} value={title} maxLength={120} autoComplete="off" aria-invalid={invalid} onChange={(event) => { setTitle(event.target.value); setInvalid(false); }}
      className="mt-1.5 min-h-11 w-full rounded-sm border border-control-border bg-surface px-3.5 text-base text-text-primary" />
  </ActionModal>;
}

function DeleteDialog({ workspaceId, discussion, onClose, onDone }: DialogProps & { onDone: () => void }) {
  const { remove } = useDiscussionActions(workspaceId);
  return <ActionModal title="Delete this discussion?" description={`“${discussion.title}” and its ${discussion.replies ? plural(discussion.replies, "reply", "replies") : "replies"} will be deleted for everyone. This can’t be undone.`}
    confirmLabel="Delete discussion" busyLabel="Deleting…" danger busy={remove.isPending} onClose={onClose}
    error={discussionActionError(remove.error, "This discussion could not be deleted. Please try again.")}
    onConfirm={() => remove.mutate({ discussionId: discussion.id }, { onSuccess: onDone })} />;
}
