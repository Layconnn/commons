"use client";

import { MessageSquare, UserMinus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import {
  CHANNEL_DESCRIPTION_MAX,
  CHANNEL_TOPIC_MAX,
  defaultNotifyLevel,
  type ConversationDetail,
  type ConversationNotifyLevel,
} from "@repo/validators/conversation";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { directError, useOpenDirect } from "@/components/direct/useDirect";
import { AddTeamToChannel } from "@/components/teams/AddTeamToChannel";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { useChannelActions, useChannelMembers } from "@/hooks/useChannels";
import { useAuth } from "@/hooks/useAuth";
import { trpc } from "@/lib/trpc/api-client";

import { channelError, channelNameProblem, fieldClasses, participantsLabel, previewChannelName } from "./channelUI";

export type ChannelDetailsTab = "about" | "people" | "settings";

const TABS: Array<{ value: ChannelDetailsTab; label: string }> = [
  { value: "about", label: "About" },
  { value: "people", label: "People" },
  { value: "settings", label: "Settings" },
];

export const LEVELS: Array<{ value: ConversationNotifyLevel; label: string; hint: string }> = [
  { value: "ALL", label: "All messages", hint: "Every new message notifies you." },
  { value: "MENTIONS", label: "Mentions", hint: "Only @mentions of you, @channel and @here." },
  { value: "NOTHING", label: "Nothing", hint: "Muted: only mentions of you by name." },
];

const ROLE_LABEL = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member", GUEST: "Guest" } as const;
const dateOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));

// One field of About that participants (topic, description) or stewards
// (name) can change in place (FR-6).
function EditableField({ label, value, empty, canEdit, multiline = false, maxLength, prefix, validate, onSave, saving, error }: {
  label: string;
  value: string;
  empty: string;
  canEdit: boolean;
  multiline?: boolean;
  maxLength: number;
  prefix?: string;
  validate?: (text: string) => string | null;
  onSave: (text: string, done: () => void) => void;
  saving: boolean;
  error: string | null;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = problem ?? (editing ? error : null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validate?.(text) ?? null;
    if (found) { setProblem(found); return; }
    onSave(text, () => setEditing(false));
  };
  if (!editing) {
    return <div className="flex items-start justify-between gap-3 border-t border-border py-3.5 first:border-t-0">
      <div className="min-w-0">
        <p className="m-0 text-xs font-medium text-text-muted">{label}</p>
        <p className={`m-0 mt-1 whitespace-pre-wrap wrap-anywhere text-sm leading-6 ${value ? "text-text-primary" : "text-text-muted"}`}>{value ? `${prefix ?? ""}${value}` : empty}</p>
      </div>
      {canEdit ? <Button size="sm" variant="ghost" aria-label={`Edit ${label.toLowerCase()}`} onClick={() => { setText(value); setProblem(null); setEditing(true); }}>Edit</Button> : null}
    </div>;
  }
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false); } };
  return <form onSubmit={submit} onKeyDown={onKeyDown} aria-label={`Edit ${label.toLowerCase()}`} className="border-t border-border py-3.5 first:border-t-0">
    <label htmlFor={id} className="block text-xs font-medium text-text-muted">{label}</label>
    {multiline
      ? <textarea id={id} autoFocus value={text} maxLength={maxLength} rows={3} onChange={(event) => { setText(event.target.value); setProblem(null); }}
        aria-invalid={Boolean(shown)} aria-describedby={shown ? `${id}-error` : undefined} className={`${fieldClasses} mt-1.5 resize-y`} />
      : <input id={id} autoFocus value={text} maxLength={maxLength} onChange={(event) => { setText(event.target.value); setProblem(null); }}
        aria-invalid={Boolean(shown)} aria-describedby={shown ? `${id}-error` : undefined} className={`${fieldClasses} mt-1.5`} />}
    {shown ? <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs text-danger">{shown}</p> : null}
    <div className="mt-2 flex justify-end gap-2">
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
      <Button size="sm" type="submit" variant="primary" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
    </div>
  </form>;
}

function AboutTab({ workspaceId, conversation }: { workspaceId: string; conversation: ConversationDetail }) {
  const { update } = useChannelActions(workspaceId);
  const [field, setField] = useState<"name" | "topic" | "description" | null>(null);
  const error = channelError(update.error, "Could not save. Please try again.");
  const save = (key: "name" | "topic" | "description") => (text: string, done: () => void) => {
    setField(key);
    const value = key === "name" ? previewChannelName(text) : text.trim();
    update.mutate({ workspaceId, conversationId: conversation.id, [key]: value }, { onSuccess: done });
  };
  const canRename = conversation.can.rename && !conversation.isGeneral;
  return <div>
    <EditableField label="Name" value={conversation.name ?? ""} prefix="#" empty="" canEdit={canRename} maxLength={100}
      validate={channelNameProblem} onSave={save("name")} saving={update.isPending && field === "name"} error={field === "name" ? error : null} />
    <EditableField label="Topic" value={conversation.topic ?? ""} empty="No topic yet." canEdit={conversation.can.editTopic} maxLength={CHANNEL_TOPIC_MAX}
      onSave={save("topic")} saving={update.isPending && field === "topic"} error={field === "topic" ? error : null} />
    <EditableField label="Description" value={conversation.description ?? ""} empty="No description yet." canEdit={conversation.can.editTopic} multiline maxLength={CHANNEL_DESCRIPTION_MAX}
      onSave={save("description")} saving={update.isPending && field === "description"} error={field === "description" ? error : null} />
    <div className="border-t border-border py-3.5">
      <p className="m-0 text-xs font-medium text-text-muted">Created</p>
      <p className="m-0 mt-1 text-sm text-text-primary">By {conversation.createdByLabel} on {dateOf(conversation.createdAt)}</p>
    </div>
    {conversation.isGeneral ? <p className="m-0 mt-1 text-xs leading-5 text-text-muted">#general includes everyone in the workspace. It can&rsquo;t be renamed, left or archived.</p> : null}
  </div>;
}

function PeopleTab({ workspaceId, conversation, onAddPeople, onOpened }: { workspaceId: string; conversation: ConversationDetail; onAddPeople: () => void; onOpened: () => void }) {
  const { user } = useAuth();
  const members = useChannelMembers(workspaceId, conversation.id);
  const { removeMember } = useChannelActions(workspaceId);
  const direct = useOpenDirect(workspaceId, onOpened);
  const [removing, setRemoving] = useState<string | null>(null);
  const target = members.data?.find((member) => member.id === removing);
  const canRemove = conversation.can.removePeople && !conversation.isGeneral && !conversation.archivedAt;
  return <div>
    <div className="flex items-center justify-between gap-3 pb-3">
      <p className="m-0 text-sm text-text-secondary">{participantsLabel(members.data?.length ?? conversation.memberCount)}</p>
      {conversation.can.addPeople && !conversation.archivedAt ? <Button size="sm" variant="secondary" onClick={onAddPeople}>Add people</Button> : null}
    </div>
    {members.isLoading ? <p role="status" className="text-sm text-text-muted">Loading people…</p> : null}
    {members.error ? <p role="alert" className="text-sm text-danger">{channelError(members.error, "Could not load people.")}</p> : null}
    {/* H7 slots (channel people): enterprise rows fill their own component's body. */}
    <AddTeamToChannel workspaceId={workspaceId} conversationId={conversation.id} canManage={canRemove} />
    {/* /H7 slots */}
    {direct.error ? <p role="alert" className="mb-2 text-sm text-danger">{directError(direct.error, "Could not open the message. Please try again.")}</p> : null}
    {members.data?.length ? <div className="max-h-[50dvh] overflow-y-auto"><DataTable
      label="People in this channel"
      rows={members.data}
      rowKey={(member) => member.id}
      rowName={(member) => member.label}
      columns={[
        { key: "name", header: "Name", cell: (member) => <RowTitle icon={<UserAvatar name={member.label} photo={member.avatarKey} className="size-8" />}>{member.label}{member.id === user?.id ? " (you)" : ""}</RowTitle> },
        { key: "username", header: "Username", from: "details", cell: (member) => member.username ? `@${member.username}` : "None" },
        { key: "role", header: "Role", width: "w-24", cell: (member) => member.steward && member.role === "MEMBER" ? "Creator" : ROLE_LABEL[member.role] },
        { key: "team", header: "How they joined", from: "details", cell: (member) => member.viaTeam ? `via @${member.viaTeam}` : "By themselves, or added by someone" },
      ]}
      button={(member) => member.id === user?.id ? null : { key: "message", label: "Message", icon: MessageSquare, disabled: direct.isPending, onSelect: () => direct.open([member.id]) }}
      actions={(member) => canRemove && member.id !== user?.id ? [{ key: "remove", label: "Remove from channel", icon: UserMinus, danger: true, onSelect: () => { removeMember.reset(); setRemoving(member.id); } }] : []}
    /></div> : null}
    {target ? <ActionModal title={`Remove ${target.label}?`} description={`They leave #${conversation.name}. ${conversation.kind === "PRIVATE_CHANNEL" ? "Someone in it has to add them back." : "They can join again."}`} confirmLabel="Remove" busyLabel="Removing…" danger
      busy={removeMember.isPending} error={channelError(removeMember.error, "Could not remove them. Please try again.")} onClose={() => setRemoving(null)}
      onConfirm={() => removeMember.mutate({ workspaceId, conversationId: conversation.id, userId: target.id }, { onSuccess: () => setRemoving(null) })} /> : null}
  </div>;
}

function SettingsTab({ workspaceId, conversation, onLeft }: { workspaceId: string; conversation: ConversationDetail; onLeft: () => void }) {
  const { leave, archive, unarchive } = useChannelActions(workspaceId);
  const utils = trpc.useUtils();
  const setLevel = trpc.conversation.setNotifyLevel.useMutation({
    onSettled: () => {
      void utils.conversation.get.invalidate({ workspaceId, conversationId: conversation.id });
      void utils.conversation.list.invalidate({ workspaceId });
    },
  });
  const [confirmArchive, setConfirmArchive] = useState(false);
  const levelName = useId();
  // The choice shows at once; it settles to the saved level (or back, on an error).
  const [choosing, setChoosing] = useState<ConversationNotifyLevel | null>(null);
  const level = choosing ?? conversation.notifyLevel ?? defaultNotifyLevel(conversation.kind);
  const ref = { workspaceId, conversationId: conversation.id };
  const error = channelError(setLevel.error ?? leave.error ?? archive.error ?? unarchive.error, "Could not save. Please try again.");
  return <div className="space-y-6">
    {conversation.participant ? <fieldset>
      <legend className="text-sm font-medium text-text-primary">Notify me about</legend>
      <div className="mt-2 space-y-1.5">
        {LEVELS.map((option) => <label key={option.value} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-sm px-2 py-2 hover:bg-surface-hover">
          <input type="radio" name={levelName} value={option.value} checked={level === option.value} disabled={setLevel.isPending}
            onChange={() => { setChoosing(option.value); setLevel.mutate({ ...ref, level: option.value }, { onSettled: () => setChoosing(null) }); }} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
          <span className="min-w-0 text-sm">
            <span className="block font-medium text-text-primary">{option.label}{option.value === defaultNotifyLevel(conversation.kind) ? <span className="font-normal text-text-muted"> (default)</span> : null}</span>
            <span className="block text-xs leading-5 text-text-muted">{option.hint}</span>
          </span>
        </label>)}
      </div>
    </fieldset> : null}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <div className="space-y-3 border-t border-border pt-4">
      {conversation.can.leave && !conversation.isGeneral ? <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 max-w-[36ch] text-sm text-text-secondary">{conversation.kind === "PRIVATE_CHANNEL" ? "Leave this channel. Someone in it has to add you back." : "Leave this channel. You can join again from Browse."}</p>
        <Button variant="secondary" disabled={leave.isPending} onClick={() => leave.mutate(ref, { onSuccess: onLeft })}>{leave.isPending ? "Leaving..." : "Leave channel"}</Button>
      </div> : null}
      {conversation.can.archive && !conversation.isGeneral ? conversation.archivedAt
        ? <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 max-w-[36ch] text-sm text-text-secondary">Unarchive to let people post again.</p>
          <Button variant="secondary" disabled={unarchive.isPending} onClick={() => unarchive.mutate(ref)}>{unarchive.isPending ? "Unarchiving..." : "Unarchive channel"}</Button>
        </div>
        : <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 max-w-[36ch] text-sm text-text-secondary">Archive to make it read-only for everyone. It stays in search and Browse.</p>
          {confirmArchive
            ? <span className="flex gap-2">
              <Button variant="ghost" onClick={() => setConfirmArchive(false)} disabled={archive.isPending}>Keep it</Button>
              <Button variant="danger" disabled={archive.isPending} onClick={() => archive.mutate(ref, { onSuccess: () => setConfirmArchive(false) })}>{archive.isPending ? "Archiving..." : "Archive"}</Button>
            </span>
            : <Button variant="secondary" onClick={() => setConfirmArchive(true)}>Archive channel</Button>}
        </div> : null}
      {conversation.isGeneral ? <p className="m-0 text-xs leading-5 text-text-muted">Everyone stays in #general, so it has no Leave or Archive.</p> : null}
    </div>
  </div>;
}

// Channel details (real time FRD, F3): About (name, topic, description,
// created by and date), People (list, add, remove) and Settings
// (notification level, leave, archive). What shows follows the viewer's
// permissions from conversation.get; the server checks every change again.
export function ChannelDetails({ workspaceId, conversation, initialTab = "about", onClose, onAddPeople }: {
  workspaceId: string;
  conversation: ConversationDetail;
  initialTab?: ChannelDetailsTab;
  onClose: () => void;
  onAddPeople: () => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<ChannelDetailsTab>(initialTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((item) => item.value === tab);
    const next = event.key === "ArrowRight" ? (index + 1) % TABS.length
      : event.key === "ArrowLeft" ? (index - 1 + TABS.length) % TABS.length
        : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(TABS[next]!.value);
    tabRefs.current[next]?.focus();
  };
  return <Modal title={`#${conversation.name ?? ""}`} description={conversation.kind === "PRIVATE_CHANNEL" ? "Private channel" : "Public channel"} onClose={onClose} initialFocus="[role=tab][aria-selected=true]">
    <div role="tablist" aria-label="Channel details" onKeyDown={onTabKey} className="flex gap-1 border-b border-border">
      {TABS.map((item, index) => {
        const selected = item.value === tab;
        return <button key={item.value} ref={(node) => { tabRefs.current[index] = node; }} type="button" role="tab" id={`${baseId}-${item.value}`}
          aria-selected={selected} aria-controls={`${baseId}-${item.value}-panel`} tabIndex={selected ? 0 : -1} onClick={() => setTab(item.value)}
          className={`-mb-px min-h-10 border-b-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-focus-ring ${selected ? "border-brand-link text-text-primary" : "border-transparent text-text-secondary hover:text-text-primary"}`}>
          {item.label}
        </button>;
      })}
    </div>
    <div role="tabpanel" id={`${baseId}-${tab}-panel`} aria-labelledby={`${baseId}-${tab}`} className="pt-4">
      {tab === "about" ? <AboutTab workspaceId={workspaceId} conversation={conversation} /> : null}
      {tab === "people" ? <PeopleTab workspaceId={workspaceId} conversation={conversation} onAddPeople={onAddPeople} onOpened={onClose} /> : null}
      {tab === "settings" ? <SettingsTab workspaceId={workspaceId} conversation={conversation}
        onLeft={() => { onClose(); if (conversation.kind === "PRIVATE_CHANNEL") router.push(`/workspace/${workspaceId}/channels`); }} /> : null}
    </div>
  </Modal>;
}
