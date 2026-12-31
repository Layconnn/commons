"use client";

import { Check, LoaderCircle, Search, X } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";

import { Modal } from "@/components/common/Modal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PresenceDot } from "@/components/presence/PresenceDot";
import { Button } from "@/components/ui/Button";
import { useDebounced } from "@/hooks/useDebounced";
import { trpc } from "@/lib/trpc/api-client";
import { GROUP_OTHERS_MAX, type ConversationPerson } from "@repo/validators/conversation";

import { directError, directFieldClasses, useOpenDirect } from "./useDirect";

type Candidate = ConversationPerson & { self: boolean };

// New message (real time FRD, F4, FR-15): pick one person for a direct
// message, up to 8 others for a group, or yourself. Open goes to the existing
// conversation for exactly those people, or to its draft, where the first
// message creates it. The picker refreshes live as members join or leave
// (direct.candidates follows membership and presence notices).
export function NewMessageDialog({ workspaceId, onClose, initial = [] }: {
  workspaceId: string;
  onClose: () => void;
  // People already chosen (from a person's card).
  initial?: ConversationPerson[];
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<ConversationPerson[]>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const debounced = useDebounced(query.trim(), 200);
  const candidates = trpc.direct.candidates.useQuery({ workspaceId, query: debounced || undefined }, { placeholderData: (previous) => previous });
  const opener = useOpenDirect(workspaceId, onClose);
  const chosenIds = useMemo(() => new Set(chosen.map((person) => person.id)), [chosen]);
  const full = chosen.length >= GROUP_OTHERS_MAX;
  const people: Candidate[] = candidates.data ?? [];
  const self = people.find((person) => person.self);
  const others = people.filter((person) => !person.self);

  const toggle = (person: Candidate) => {
    opener.reset();
    setProblem(null);
    if (chosenIds.has(person.id)) { setChosen((current) => current.filter((item) => item.id !== person.id)); return; }
    if (full) { setProblem(`Up to ${GROUP_OTHERS_MAX} people besides you.`); return; }
    setChosen((current) => [...current, { id: person.id, label: person.label, username: person.username, avatarKey: person.avatarKey }]);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (opener.isPending) return;
    if (!chosen.length) { setProblem("Choose at least one person, or message yourself."); return; }
    opener.open(chosen.map((person) => person.id));
  };

  const error = problem ?? directError(opener.error, "Could not open the conversation. Please try again.");
  const listError = candidates.error && !candidates.data ? directError(candidates.error, "Could not load people. Please try again.") : null;

  return <Modal title="New message" description="Choose one person, or up to 8 for a group." onClose={onClose} busy={opener.isPending}>
    <form onSubmit={submit} aria-label="New message" className="space-y-4">
      {chosen.length ? <ul aria-label="To" className="flex flex-wrap gap-1.5">
        {chosen.map((person) => <li key={person.id}>
          <button type="button" onClick={() => setChosen((current) => current.filter((item) => item.id !== person.id))}
            aria-label={`Remove ${person.label}`}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface-subtle py-1 pl-1 pr-2.5 text-xs font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
            <UserAvatar name={person.label} photo={person.avatarKey} className="size-6 text-[10px]" />
            <span className="max-w-40 truncate">{person.label}</span>
            <X size={13} aria-hidden="true" className="text-text-muted" />
          </button>
        </li>)}
      </ul> : null}

      <div>
        <label htmlFor={`${id}-search`} className="block text-sm font-medium text-text-primary">To</label>
        <div className="relative mt-1.5">
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input id={`${id}-search`} value={query} onChange={(event) => setQuery(event.target.value)} type="search" autoComplete="off"
            maxLength={80} placeholder="Search people by name or @username" aria-describedby={`${id}-count`} className={`${directFieldClasses} pl-9`} />
        </div>
        <p id={`${id}-count`} className="mt-1.5 text-xs text-text-muted">{chosen.length} of {GROUP_OTHERS_MAX} chosen</p>
      </div>

      <div className="max-h-[min(22rem,45dvh)] overflow-y-auto rounded-xl border border-border-subtle">
        {candidates.isLoading ? <p role="status" className="flex items-center gap-2 px-4 py-3 text-sm text-text-muted"><LoaderCircle size={15} aria-hidden="true" className="animate-spin" /> Loading people…</p> : null}
        {listError ? <p role="alert" className="px-4 py-3 text-sm text-danger">{listError}</p> : null}
        {candidates.data && !others.length && !self ? <p className="px-4 py-3 text-sm text-text-muted">No one matches &ldquo;{debounced}&rdquo;.</p> : null}
        {self && !chosen.length ? <button type="button" onClick={() => opener.open([])} disabled={opener.isPending}
          className="flex min-h-12 w-full items-center gap-3 border-b border-border-subtle px-4 py-2 text-left text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60">
          <UserAvatar name={self.label} photo={self.avatarKey} className="size-8" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-text-primary">{self.label} (you)</span>
            <span className="block truncate text-xs text-text-muted">Message yourself: notes, drafts and links</span>
          </span>
        </button> : null}
        {others.length ? <ul aria-label="People" className="divide-y divide-border-subtle">
          {others.map((person) => {
            const selected = chosenIds.has(person.id);
            return <li key={person.id}>
              <button type="button" role="checkbox" aria-checked={selected} onClick={() => toggle(person)}
                aria-disabled={!selected && full ? true : undefined}
                className={`flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${!selected && full ? "opacity-60" : ""}`}>
                <span className="relative shrink-0">
                  <UserAvatar name={person.label} photo={person.avatarKey} className="size-8" />
                  <PresenceDot workspaceId={workspaceId} userId={person.id} label={person.label} className="absolute -bottom-0.5 -right-0.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-text-primary">{person.label}</span>
                  {person.username && person.username !== person.label ? <span className="block truncate text-xs text-text-muted">@{person.username}</span> : null}
                </span>
                <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-md border ${selected ? "border-brand-action bg-brand-action text-on-brand-action" : "border-control-border bg-surface"}`}>
                  {selected ? <Check size={13} strokeWidth={2.5} /> : null}
                </span>
              </button>
            </li>;
          })}
        </ul> : null}
      </div>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={opener.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={opener.isPending || !chosen.length}>
          {opener.isPending ? "Opening…" : chosen.length > 1 ? "Open group message" : "Open conversation"}
        </Button>
      </div>
    </form>
  </Modal>;
}
