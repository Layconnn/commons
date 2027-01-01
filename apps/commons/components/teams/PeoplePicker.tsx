"use client";

import { Check, Search, X } from "lucide-react";
import { useId, useState } from "react";

import { UserAvatar } from "@/components/common/UserAvatar";
import { useAuth } from "@/hooks/useAuth";
import { useDebounced } from "@/hooks/useDebounced";
import { useMentionMembers } from "@/hooks/useMentionMembers";

// Chooses full members for a team (H7 F2.1, F2.2). The member search leaves
// the viewer out, so they are offered here when what is typed matches them.
export type TeamPerson = { id: string; label: string; username: string; avatarKey: string | null };

export function PeoplePicker({ workspaceId, chosen, onChange, memberIds = [], label = "Find people", disabled = false }: {
  workspaceId: string;
  chosen: TeamPerson[];
  onChange: (people: TeamPerson[]) => void;
  // Already in the team.
  memberIds?: string[];
  label?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const { user } = useAuth();
  const [text, setText] = useState("");
  // The member search takes letters, digits and underscores.
  const query = useDebounced(text.trim().replace(/^@/, "").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 30), 150);
  const found = useMentionMembers(workspaceId, query, true);
  const others: TeamPerson[] = (found.data ?? []).map((person) => ({ id: person.id, label: person.name?.trim() || person.username, username: person.username, avatarKey: person.avatarKey }));
  const self: TeamPerson | null = user ? { id: user.id, label: user.name?.trim() || user.username, username: user.username, avatarKey: user.avatarKey ?? null } : null;
  const matchesSelf = self && (!query || `${self.label} ${self.username}`.toLowerCase().includes(query.toLowerCase()));
  const results = matchesSelf ? [self, ...others] : others;
  const toggle = (person: TeamPerson) => onChange(chosen.some((item) => item.id === person.id) ? chosen.filter((item) => item.id !== person.id) : [...chosen, person]);
  return <div>
    {chosen.length ? <ul aria-label="People chosen" className="m-0 mb-3 flex max-h-28 list-none flex-wrap gap-1.5 overflow-y-auto p-0">
      {chosen.map((person) => <li key={person.id}>
        <button type="button" disabled={disabled} onClick={() => toggle(person)} aria-label={`Remove ${person.label}`}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 text-xs font-medium text-text-primary hover:bg-surface-hover">
          {person.label}<X size={12} aria-hidden="true" />
        </button>
      </li>)}
    </ul> : null}
    <label htmlFor={`${id}-search`} className="block text-sm font-medium text-text-primary">{label}</label>
    <div className="mt-1.5 flex min-h-10 items-center gap-2 rounded-sm border border-control-border bg-surface px-3 canopy-field-frame">
      <Search size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
      <input id={`${id}-search`} value={text} maxLength={40} disabled={disabled} autoComplete="off" spellCheck={false} placeholder="Name or username"
        onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
        className="h-10 w-full min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted canopy-inset" />
    </div>
    <ul aria-label="Members" className="m-0 mt-2 max-h-52 list-none overflow-y-auto rounded-sm border border-border-subtle p-0">
      {results.map((person) => {
        const member = memberIds.includes(person.id);
        const selected = chosen.some((item) => item.id === person.id);
        return <li key={person.id} className="border-t border-border-subtle first:border-t-0">
          <button type="button" disabled={disabled || member} aria-pressed={member ? undefined : selected} onClick={() => toggle(person)}
            className={`flex min-h-12 w-full items-center gap-3 px-3 text-left text-sm transition-colors duration-150 disabled:cursor-default ${selected ? "bg-callout" : "hover:bg-surface-hover"}`}>
            <UserAvatar name={person.label} photo={person.avatarKey} className="size-7" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-text-primary">{person.label}{person.id === user?.id ? " (you)" : ""}</span>
              <span className="block truncate text-xs text-text-muted">@{person.username}</span>
            </span>
            {member ? <span className="shrink-0 text-xs text-text-muted">In the team</span> : selected ? <Check size={16} aria-hidden="true" className="shrink-0 text-brand-link" /> : null}
          </button>
        </li>;
      })}
      {found.isLoading ? <li role="status" className="px-3 py-4 text-sm text-text-muted">Looking…</li> : null}
      {found.data && !results.length ? <li className="px-3 py-4 text-sm text-text-muted">No members match.</li> : null}
    </ul>
  </div>;
}
