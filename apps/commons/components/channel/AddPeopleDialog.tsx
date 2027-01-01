"use client";

import { Check, Search, X } from "lucide-react";
import { useId, useState } from "react";

import { CHANNEL_ADD_MAX } from "@repo/validators/conversation";
import { Modal } from "@/components/common/Modal";
import { GuestLabel } from "@/components/common/GuestLabel";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { useChannelActions, useChannelMembers } from "@/hooks/useChannels";
import { useDebounced } from "@/hooks/useDebounced";
import { useMentionMembers } from "@/hooks/useMentionMembers";

import { channelError } from "./channelUI";

type Person = { id: string; label: string; username: string; avatarKey: string | null };

// Add people to a channel (real time FRD, F3, FR-4): any participant picks
// workspace members, up to 50 at once. People already in it show as such.
// Everyone in it sees "Ada added Sam and Lin." live; people added to a
// private channel get a notification.
export function AddPeopleDialog({ workspaceId, conversationId, channelName, onClose }: { workspaceId: string; conversationId: string; channelName: string; onClose: () => void }) {
  const { addMembers } = useChannelActions(workspaceId);
  const members = useChannelMembers(workspaceId, conversationId);
  const searchId = useId();
  const listId = useId();
  const [text, setText] = useState("");
  // The member search takes letters, digits and underscores.
  const query = useDebounced(text.trim().replace(/^@/, "").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 30), 150);
  const found = useMentionMembers(workspaceId, query, true);
  const [chosen, setChosen] = useState<Person[]>([]);
  const inChannel = new Set((members.data ?? []).map((member) => member.id));
  const results: Person[] = (found.data ?? []).map((user) => ({ id: user.id, label: user.name?.trim() || user.username, username: user.username, avatarKey: user.avatarKey }));
  const error = channelError(addMembers.error, "Could not add people. Please try again.");

  const toggle = (person: Person) => {
    addMembers.reset();
    setChosen((current) => current.some((item) => item.id === person.id)
      ? current.filter((item) => item.id !== person.id)
      : current.length >= CHANNEL_ADD_MAX ? current : [...current, person]);
  };
  const submit = () => {
    if (!chosen.length || addMembers.isPending) return;
    addMembers.mutate({ workspaceId, conversationId, userIds: chosen.map((person) => person.id) }, { onSuccess: onClose });
  };

  return <Modal title={`Add people to #${channelName}`} description="They'll see its messages and can post." onClose={onClose} busy={addMembers.isPending}>
    <div className="space-y-4">
      {chosen.length ? <ul aria-label="People to add" className="flex flex-wrap gap-1.5">
        {chosen.map((person) => <li key={person.id}>
          <button type="button" onClick={() => toggle(person)} aria-label={`Remove ${person.label}`}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 text-xs font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
            {person.label}<X size={12} aria-hidden="true" />
          </button>
        </li>)}
      </ul> : null}
      <div>
        <label htmlFor={searchId} className="block text-sm font-medium text-text-primary">Find people</label>
        <div className="mt-1.5 flex min-h-10 items-center gap-2 rounded-[10px] border border-control-border bg-surface px-3 focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring/25">
          <Search size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
          <input id={searchId} value={text} maxLength={40} autoComplete="off" spellCheck={false} placeholder="Name or username" aria-controls={listId}
            onChange={(event) => setText(event.target.value)} className="h-10 w-full min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted !outline-none" />
        </div>
      </div>
      <ul id={listId} aria-label="Members" className="max-h-64 overflow-y-auto rounded-xl border border-border-subtle">
        {results.map((person) => {
          const member = inChannel.has(person.id);
          const selected = chosen.some((item) => item.id === person.id);
          return <li key={person.id} className="border-t border-border-subtle first:border-t-0">
            <button type="button" disabled={member} aria-pressed={member ? undefined : selected} onClick={() => toggle(person)}
              className={`flex min-h-12 w-full items-center gap-3 px-3 text-left text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-default ${selected ? "bg-callout" : "hover:bg-surface-hover"}`}>
              <UserAvatar name={person.label} photo={person.avatarKey} className="size-7" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-text-primary">{person.label}<GuestLabel workspaceId={workspaceId} member={person} /></span>
                <span className="block truncate text-xs text-text-muted">@{person.username}</span>
              </span>
              {member ? <span className="shrink-0 text-xs text-text-muted">In channel</span> : selected ? <Check size={16} aria-hidden="true" className="shrink-0 text-brand-link" /> : null}
            </button>
          </li>;
        })}
        {found.data && !results.length ? <li className="px-3 py-4 text-sm text-text-muted">No members match.</li> : null}
        {found.isLoading ? <li role="status" className="px-3 py-4 text-sm text-text-muted">Looking…</li> : null}
      </ul>
      {chosen.length >= CHANNEL_ADD_MAX ? <p className="text-xs text-text-muted">You can add up to {CHANNEL_ADD_MAX} people at once.</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={addMembers.isPending}>{chosen.length ? "Cancel" : "Skip for now"}</Button>
        <Button variant="primary" onClick={submit} disabled={!chosen.length || addMembers.isPending}>
          {addMembers.isPending ? "Adding..." : chosen.length ? `Add ${chosen.length === 1 ? "1 person" : `${chosen.length} people`}` : "Add"}
        </Button>
      </div>
    </div>
  </Modal>;
}
