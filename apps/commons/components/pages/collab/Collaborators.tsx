"use client";

import { Popover, Portal } from "@chakra-ui/react";
import { Eye, PencilLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { UserAvatar } from "@/components/common/UserAvatar";
import { floatPanelClasses, overlayLabelClasses } from "@/components/ui/overlay";
import { usePage } from "@/hooks/usePage";
import { presenceLine, presenceMode } from "@/lib/pages/labels";
import { pageAwareness, type Collaborator } from "@/lib/pages/sync/awareness";

import { ANNOUNCE_EVERY_MS, presenceAnnouncement, presenceChanges, usePresence } from "./presence";

// Who is here (knowledge FRD, FR-53): the people with the page open, from its
// awareness (lib/pages/sync/awareness.ts), in the page header. A face pile
// with "Ada and Sam are here"; it opens the list with each person's avatar,
// name and "editing" or "viewing" in words, not only colour. Joining and
// leaving are announced politely, at most once per 10 seconds. It also tells
// the others when this member can only read now (FR-57), so they show as
// viewing. Live: awareness arrives on the page channel; nothing shows while
// polling (FR-58), where CollabNotices explains why.
export type CollaboratorsProps = { pageId: string };

// Joins and leaves arriving right after connecting are the people already here.
const SETTLE_MS = 2_500;
const FACES = 3;

function Face({ person, size = "size-7" }: { person: Collaborator; size?: string }) {
  return <span className="relative inline-flex shrink-0 rounded-full bg-surface p-[2px]" style={{ boxShadow: `inset 0 0 0 2px ${person.color}` }}>
    <UserAvatar name={person.name} className={`${size} text-[10px]`} />
  </span>;
}

// Polite announcements of who joined and left, batched to one every 10 seconds.
function useArrivals(people: readonly Collaborator[], connected: boolean): string {
  const [message, setMessage] = useState("");
  const previous = useRef<readonly Collaborator[]>([]);
  const connectedAt = useRef(0);
  const pending = useRef({ joined: new Map<string, string>(), left: new Map<string, string>() });
  const lastAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (connected) connectedAt.current = Date.now();
    previous.current = [];
  }, [connected]);

  useEffect(() => {
    const changes = presenceChanges(previous.current, people);
    previous.current = people;
    if (!connected || Date.now() - connectedAt.current < SETTLE_MS) return;
    const queue = pending.current;
    for (const person of changes.joined) {
      if (queue.left.has(person.userId)) queue.left.delete(person.userId);
      else queue.joined.set(person.userId, person.name);
    }
    for (const person of changes.left) {
      if (queue.joined.has(person.userId)) queue.joined.delete(person.userId);
      else queue.left.set(person.userId, person.name);
    }
    if (!queue.joined.size && !queue.left.size) return;
    if (timer.current) return;
    const flush = () => {
      timer.current = undefined;
      const text = presenceAnnouncement([...queue.joined.values()], [...queue.left.values()]);
      queue.joined.clear();
      queue.left.clear();
      if (!text) return;
      lastAt.current = Date.now();
      setMessage(text);
    };
    timer.current = setTimeout(flush, Math.max(0, lastAt.current + ANNOUNCE_EVERY_MS - Date.now()));
  }, [people, connected]);

  useEffect(() => () => clearTimeout(timer.current), []);
  return message;
}

export function Collaborators({ pageId }: CollaboratorsProps) {
  const { people, connected } = usePresence(pageId);
  const page = usePage(pageId);
  const canEdit = Boolean(page.data?.viewer.canEdit && !page.data.archivedAt);
  const [open, setOpen] = useState(false);
  const announcement = useArrivals(people, connected);

  // Losing edit access shows this member as viewing to the others (FR-57).
  useEffect(() => {
    if (page.data) pageAwareness(pageId).setMode(canEdit ? "edit" : "view");
  }, [pageId, canEdit, page.data]);

  const line = presenceLine(people.map((person) => person.name));
  const shown = people.slice(0, FACES);
  const rest = people.length - shown.length;

  return <>
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    {people.length ? <Popover.Root open={open} onOpenChange={(details) => setOpen(details.open)} positioning={{ placement: "bottom-end", strategy: "fixed", gutter: 8 }}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`${line}. Show who is here`}
          className="inline-flex min-h-10 min-w-10 items-center gap-2 rounded-full border border-border-subtle bg-surface py-1 pl-1 pr-1 text-[0.8125rem] font-medium text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring motion-reduce:transition-none sm:pr-3"
        >
          <span aria-hidden="true" className="flex items-center">
            {shown.map((person, index) => <span key={person.userId} className={index ? "-ml-2" : ""}><Face person={person} /></span>)}
            {rest > 0 ? <span className="-ml-2 grid size-8 place-items-center rounded-full border-2 border-surface bg-surface-active text-[11px] font-semibold text-text-secondary">+{rest}</span> : null}
          </span>
          <span aria-hidden="true" className="hidden max-w-[14rem] truncate sm:inline">{line}</span>
        </button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner className="z-40">
          <Popover.Content unstyled className={`${floatPanelClasses} w-[min(18rem,calc(100vw-1rem))] p-1.5`}>
            <Popover.Title className={`${overlayLabelClasses} px-2.5 pb-1.5 pt-1`}>On this page</Popover.Title>
            <ul aria-label="People on this page" className="flex max-h-72 flex-col overflow-y-auto">
              {people.map((person) => <li key={person.userId} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-1.5">
                <Face person={person} size="size-6" />
                <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium text-text-primary">{person.name}</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-muted">
                  {person.mode === "edit" ? <PencilLine aria-hidden="true" size={13} /> : <Eye aria-hidden="true" size={13} />}
                  {presenceMode(person.mode)}
                </span>
              </li>)}
            </ul>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root> : null}
  </>;
}
