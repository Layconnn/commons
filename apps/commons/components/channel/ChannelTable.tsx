"use client";

import { Archive, ArchiveRestore, ArrowUpRight, Bell, Check, Hash, LogIn, LogOut, PanelRightOpen, Pencil, UserPlus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { inferRouterOutputs } from "@trpc/server";

import { CHANNEL_DESCRIPTION_MAX, CHANNEL_TOPIC_MAX, defaultNotifyLevel, type ConversationDetail, type ConversationNotifyLevel } from "@repo/validators/conversation";
import type { AppRouter } from "@/server/api/root";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useChannelActions } from "@/hooks/useChannels";
import { trpc } from "@/lib/trpc/api-client";

import { AddPeopleDialog } from "./AddPeopleDialog";
import { ChannelDetails, LEVELS } from "./ChannelDetails";
import { channelError, channelNameProblem, fieldClasses, participantsLabel, previewChannelName } from "./channelUI";

type Channel = inferRouterOutputs<AppRouter>["channel"]["browse"][number];
type Kind = "join" | "leave" | "details" | "people" | "notify" | "edit" | "archive" | "unarchive";

// The workspace's public channels, one row each. Everyone stays in #general,
// so it has no Leave or Archive (FR-8). Who made a channel is not in the list:
// its creator finds Archive in the details, a manager also in the menu.
export function ChannelTable({ workspaceId, label, channels, canManage }: { workspaceId: string; label: string; channels: Channel[]; canManage: boolean }) {
  const { say, copyAction, notice } = useListNotice();
  const [dialog, setDialog] = useState<{ kind: Kind; channel: Channel } | null>(null);
  const close = () => setDialog(null);
  const done = (text: string) => { close(); say(text); };
  const href = (channel: Channel) => `/workspace/${workspaceId}/c/${channel.id}`;
  const general = (channel: Channel) => channel.name === "general";
  const props = dialog ? { workspaceId, channel: dialog.channel, onClose: close, onDone: done } : null;

  return <>
    <DataTable
      label={label}
      rows={channels}
      rowKey={(channel) => channel.id}
      rowName={(channel) => `#${channel.name}`}
      details={false}
      columns={[
        { key: "name", header: "Channel", cell: (channel) => <RowTitle icon={channel.archivedAt ? <Archive size={16} aria-hidden="true" /> : <Hash size={16} aria-hidden="true" />}><RowLink href={href(channel)}>{channel.name}</RowLink></RowTitle> },
        { key: "joined", header: "You", width: "w-28", from: "sm", cell: (channel) => channel.joined
          ? <span className="inline-flex items-center gap-1 font-semibold text-text-primary"><Check size={14} aria-hidden="true" />Joined</span> : "Not joined" },
        { key: "members", header: "People", width: "w-28", from: "md", cell: (channel) => participantsLabel(channel.memberCount) },
        { key: "description", header: "Description", width: "w-[26%]", from: "lg", cell: (channel) => channel.description || "No description" },
      ]}
      button={(channel) => channel.joined || channel.archivedAt
        ? { key: "open", label: "Open", icon: ArrowUpRight, href: href(channel) }
        : { key: "join", label: "Join", icon: LogIn, onSelect: () => setDialog({ kind: "join", channel }) }}
      actions={(channel) => {
        const open = (kind: Kind) => () => setDialog({ kind, channel });
        const active = !channel.archivedAt;
        return [
          ...(channel.joined || !active ? [] : [{ key: "open", label: "Open", icon: ArrowUpRight, href: href(channel) }]),
          { key: "details", label: "View details", icon: PanelRightOpen, onSelect: open("details") },
          copyAction(href(channel)),
          ...(channel.joined && active ? [
            { key: "people", label: "Add people", icon: UserPlus, onSelect: open("people") },
            { key: "edit", label: "Edit channel", icon: Pencil, onSelect: open("edit") },
          ] : []),
          ...(channel.joined ? [{ key: "notify", label: "Notifications", icon: Bell, onSelect: open("notify") }] : []),
          ...(channel.joined && !general(channel) ? [{ key: "leave", label: "Leave channel", icon: LogOut, danger: true, onSelect: open("leave") }] : []),
          ...(canManage && !general(channel) ? [active
            ? { key: "archive", label: "Archive channel", icon: Archive, danger: true, onSelect: open("archive") }
            : { key: "unarchive", label: "Unarchive channel", icon: ArchiveRestore, onSelect: open("unarchive") }] : []),
        ];
      }}
    />
    {props && dialog?.kind === "join" ? <ChangeDialog {...props} change="join" /> : null}
    {props && dialog?.kind === "leave" ? <ChangeDialog {...props} change="leave" /> : null}
    {props && dialog?.kind === "archive" ? <ChangeDialog {...props} change="archive" /> : null}
    {props && dialog?.kind === "unarchive" ? <ChangeDialog {...props} change="unarchive" /> : null}
    {props && dialog?.kind === "people" ? <DialogLayer><AddPeopleDialog workspaceId={workspaceId} conversationId={dialog.channel.id} channelName={dialog.channel.name} onClose={close} /></DialogLayer> : null}
    {props && dialog && (dialog.kind === "details" || dialog.kind === "notify" || dialog.kind === "edit")
      ? <WithDetail {...props}>{(conversation) => dialog.kind === "details"
        ? <ChannelDetails workspaceId={workspaceId} conversation={conversation} onClose={close} onAddPeople={() => setDialog({ kind: "people", channel: dialog.channel })} />
        : dialog.kind === "notify" ? <NotifyDialog {...props} conversation={conversation} /> : <EditDialog {...props} conversation={conversation} />}</WithDetail> : null}
    {notice}
  </>;
}

type DialogProps = { workspaceId: string; channel: Channel; onClose: () => void; onDone: (text: string) => void };

const CHANGES = {
  join: { title: "Join", confirm: "Join channel", busy: "Joining…", text: "You see its messages in your sidebar and can post. Everyone in it sees that you joined.", done: "You joined", danger: false },
  leave: { title: "Leave", confirm: "Leave channel", busy: "Leaving…", text: "It leaves your sidebar. You can join again from this page.", done: "You left", danger: true },
  archive: { title: "Archive", confirm: "Archive channel", busy: "Archiving…", text: "Nobody can post in it any more. It stays readable here and in search, and you can unarchive it.", done: "Archived", danger: true },
  unarchive: { title: "Unarchive", confirm: "Unarchive channel", busy: "Unarchiving…", text: "People can post in it again.", done: "Unarchived", danger: false },
} as const;

function ChangeDialog({ workspaceId, channel, change, onClose, onDone }: DialogProps & { change: keyof typeof CHANGES }) {
  const mutation = useChannelActions(workspaceId)[change];
  const words = CHANGES[change];
  return <ActionModal title={`${words.title} #${channel.name}?`} description={words.text} confirmLabel={words.confirm} busyLabel={words.busy} danger={words.danger} busy={mutation.isPending}
    error={channelError(mutation.error, `Could not ${change} the channel. Please try again.`)} onClose={onClose}
    onConfirm={() => mutation.mutate({ workspaceId, conversationId: channel.id }, { onSuccess: () => onDone(`${words.done} #${channel.name}.`) })} />;
}

// What the list does not carry: the topic, the level, and what this person may change.
function WithDetail({ workspaceId, channel, onClose, children }: DialogProps & { children: (conversation: ConversationDetail) => ReactNode }) {
  const detail = trpc.conversation.get.useQuery({ workspaceId, conversationId: channel.id });
  return <DialogLayer>{detail.data ? children(detail.data) : <Modal title={`#${channel.name}`} onClose={onClose}>
    {detail.error ? <ErrorState title="Could not load the channel" onRetry={() => void detail.refetch()} retrying={detail.isFetching} /> : <LoadingState label="Loading the channel…" />}
  </Modal>}</DialogLayer>;
}

function NotifyDialog({ workspaceId, conversation, onClose, onDone }: DialogProps & { conversation: ConversationDetail }) {
  const utils = trpc.useUtils();
  const name = useId();
  const usual = defaultNotifyLevel(conversation.kind);
  const [level, setLevel] = useState<ConversationNotifyLevel>(conversation.notifyLevel ?? usual);
  const save = trpc.conversation.setNotifyLevel.useMutation({ onSettled: () => {
    void utils.conversation.get.invalidate({ workspaceId, conversationId: conversation.id });
    void utils.conversation.list.invalidate({ workspaceId });
  } });
  return <ActionModal title="Notifications" description={`What #${conversation.name} tells you about.`} confirmLabel="Save" busy={save.isPending} error={channelError(save.error, "Could not save. Please try again.")} onClose={onClose}
    onConfirm={() => save.mutate({ workspaceId, conversationId: conversation.id, level }, { onSuccess: () => onDone("Notifications changed.") })}>
    <fieldset className="m-0 space-y-1 border-0 p-0">
      <legend className="sr-only">Notify me about</legend>
      {LEVELS.map((option) => <label key={option.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm px-2 py-2 hover:bg-surface-hover">
        <input type="radio" name={name} value={option.value} checked={level === option.value} onChange={() => setLevel(option.value)} className="mt-1 size-4 accent-[var(--color-brand-action)]" />
        <span><span className="block text-sm font-semibold text-text-primary">{option.label}{option.value === usual ? <span className="font-normal text-text-muted"> (default)</span> : null}</span><span className="block text-sm text-text-secondary">{option.hint}</span></span>
      </label>)}
    </fieldset>
  </ActionModal>;
}

function EditDialog({ workspaceId, conversation, onClose, onDone }: DialogProps & { conversation: ConversationDetail }) {
  const { update } = useChannelActions(workspaceId);
  const id = useId();
  const [values, setValues] = useState({ name: conversation.name ?? "", topic: conversation.topic ?? "", description: conversation.description ?? "" });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => { setProblem(null); setValues({ ...values, [key]: event.target.value }); };
  const label = "mb-1.5 block text-sm font-medium text-text-primary";
  const submit = () => {
    const found = conversation.can.rename ? channelNameProblem(values.name) : null;
    if (found) { setProblem(found); return; }
    const next = { name: previewChannelName(values.name), topic: values.topic.trim(), description: values.description.trim() };
    const changed = {
      ...(conversation.can.rename && next.name !== conversation.name ? { name: next.name } : {}),
      ...(next.topic !== (conversation.topic ?? "") ? { topic: next.topic } : {}),
      ...(next.description !== (conversation.description ?? "") ? { description: next.description } : {}),
    };
    if (!Object.keys(changed).length) { onClose(); return; }
    update.mutate({ workspaceId, conversationId: conversation.id, ...changed }, { onSuccess: () => onDone("Channel saved.") });
  };
  return <ActionModal title={`Edit #${conversation.name}`} confirmLabel="Save channel" busy={update.isPending} error={problem ?? channelError(update.error, "Could not save. Please try again.")} onClose={onClose} onConfirm={submit}>
    <div className="space-y-4">
      {conversation.can.rename ? <div><label htmlFor={`${id}-name`} className={label}>Name</label><input id={`${id}-name`} value={values.name} maxLength={100} autoComplete="off" aria-invalid={Boolean(problem)} onChange={set("name")} className={fieldClasses} /></div> : null}
      <div><label htmlFor={`${id}-topic`} className={label}>Topic</label><input id={`${id}-topic`} value={values.topic} maxLength={CHANNEL_TOPIC_MAX} autoComplete="off" onChange={set("topic")} className={fieldClasses} /></div>
      <div><label htmlFor={`${id}-description`} className={label}>Description</label><textarea id={`${id}-description`} value={values.description} rows={3} maxLength={CHANNEL_DESCRIPTION_MAX} onChange={set("description")} className={`${fieldClasses} resize-y`} /></div>
    </div>
  </ActionModal>;
}
