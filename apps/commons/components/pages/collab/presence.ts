"use client";

import { useSyncExternalStore } from "react";

import { EMPTY_PRESENCE, pageAwareness, type Collaborator, type PresenceSnapshot } from "@/lib/pages/sync/awareness";

// Who is on a page right now, from its awareness (FR-53). Empty until the
// editor and the live relay have connected, and while polling (FR-58).
export function usePresence(pageId: string): PresenceSnapshot {
  const entry = pageAwareness(pageId);
  return useSyncExternalStore(entry.subscribe, entry.snapshot, () => EMPTY_PRESENCE);
}

// Joining and leaving, said politely at most once per 10 seconds (FR-53).
export const ANNOUNCE_EVERY_MS = 10_000;

const listOf = (names: readonly string[]) => {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

// "Ada joined the page." · "Sam and Ola left the page."
export function presenceAnnouncement(joined: readonly string[], left: readonly string[]): string {
  const parts: string[] = [];
  if (joined.length) parts.push(`${listOf(joined)} joined the page.`);
  if (left.length) parts.push(`${listOf(left)} left the page.`);
  return parts.join(" ");
}

// Who joined and who left between two lists of people.
export function presenceChanges(before: readonly Collaborator[], after: readonly Collaborator[]): { joined: Collaborator[]; left: Collaborator[] } {
  const was = new Set(before.map((person) => person.userId));
  const now = new Set(after.map((person) => person.userId));
  return { joined: after.filter((person) => !was.has(person.userId)), left: before.filter((person) => !now.has(person.userId)) };
}
