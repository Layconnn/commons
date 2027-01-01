"use client";

import { useGuestDirectory } from "@/components/guests/GuestContext";

// The "Guest" label beside a guest's name (H7 FR-24): a small outlined chip
// with the word, never colour alone. A person is a guest when the query says
// so, or when the workspace on screen lists them as one.

export function GuestChip({ className = "" }: { className?: string }) {
  return <span className={`mx-1 inline-flex shrink-0 items-center self-center rounded-sm border border-control-border px-1.5 align-middle text-[11px] font-semibold leading-4 text-text-secondary ${className}`}>Guest</span>;
}

export function GuestLabel({ workspaceId, member }: {
  workspaceId?: string;
  // A person's id, and whether they are a guest here when the query says so.
  member: { id?: string | null; guest?: boolean } | null | undefined;
}) {
  const directory = useGuestDirectory();
  const here = !workspaceId || workspaceId === directory.workspaceId;
  const guest = member?.guest ?? Boolean(here && member?.id && directory.ids.has(member.id));
  return guest ? <GuestChip /> : null;
}

// After an @mention in text, where only the username is known.
export function MentionGuestLabel({ username }: { username: string }) {
  return useGuestDirectory().usernames.has(username.toLowerCase()) ? <GuestChip /> : null;
}
