import type { ConversationKind } from "@repo/validators/conversation";
import type { SystemMetadata } from "@repo/validators/message";
import type { PresenceStateValue } from "@repo/validators/presence";
import type { ScheduledFailureReason } from "@repo/validators/scheduling";

import { UNREAD_CAP } from "./limits";

// Words for conversations (real time FRD, States and copy), shared by the
// server (decision sources, notifications, search) and every screen.

type Person = { label: string };

const firstName = (label: string) => label.trim().split(/\s+/)[0] || label;

function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// "#design"; direct "Ada Lovelace"; yourself "Ada Lovelace (you)"; group
// "Ada, Sam and Lin" (more than three others: "Ada, Sam and 4 others").
export function conversationLabel(input: { kind: ConversationKind; name: string | null; others: Person[]; self?: Person | null }): string {
  if (input.kind === "PUBLIC_CHANNEL" || input.kind === "PRIVATE_CHANNEL") return `#${input.name ?? ""}`;
  if (input.others.length === 0) return input.self ? `${input.self.label} (you)` : "Just you";
  if (input.kind === "DIRECT" || input.others.length === 1) return input.others[0]!.label;
  const names = input.others.map((person) => firstName(person.label));
  if (names.length > 3) return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
  return list(names);
}

// The source a decision shows when promoted from a message or a poll (FR-26).
// Stored on the decision, which the whole workspace can read, so a private
// channel's name never appears in it (NFR-2).
export function conversationSourceTitle(kind: ConversationKind, name: string | null): string {
  if (kind === "PUBLIC_CHANNEL") return `#${name ?? ""}`;
  if (kind === "PRIVATE_CHANNEL") return "A private channel";
  return "A direct message";
}

// "99+" past the cap (FR-24).
export function unreadBadge(count: number): string {
  return count >= UNREAD_CAP ? "99+" : String(Math.max(0, count));
}

// The text a screen reader hears for a badge (FR-10).
export function mentionCountLabel(count: number): string {
  const shown = unreadBadge(count);
  return count === 1 ? "1 mention" : `${shown} mentions`;
}

export function unreadCountLabel(count: number): string {
  const shown = unreadBadge(count);
  return count === 1 ? "1 unread message" : `${shown} unread messages`;
}

// "Active", "Away", "Do not disturb until 14:00" (FR-34).
export function presenceLabel(state: PresenceStateValue, options: { dndUntil?: Date | null; timeZone?: string; now?: Date } = {}): string {
  if (state === "dnd" || (options.dndUntil && options.dndUntil.getTime() > (options.now ?? new Date()).getTime())) {
    if (!options.dndUntil) return "Do not disturb";
    const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(options.timeZone ? { timeZone: options.timeZone } : {}) }).format(options.dndUntil);
    return `Do not disturb until ${time}`;
  }
  return state === "active" ? "Active" : "Away";
}

const SYSTEM_LINE_NAMES = 10;

// System lines (FRD, States and copy) read names at render time.
export function systemLineText(metadata: SystemMetadata, actor: string, nameOf: (userId: string) => string): string {
  const ids = metadata.userIds ?? [];
  // A whole team can join at once (H7 FR-11): the first few by name.
  const people = ids.length > SYSTEM_LINE_NAMES ? `${ids.slice(0, 3).map(nameOf).join(", ")} and ${ids.length - 3} others` : list(ids.map(nameOf));
  switch (metadata.action) {
    case "joined": return `${actor} joined.`;
    case "left": return `${actor} left.`;
    case "added": return `${actor} added ${people}.`;
    case "removed": return `${actor} removed ${people}.`;
    case "topic": return metadata.topic ? `${actor} set the topic: ${metadata.topic}` : `${actor} cleared the topic.`;
    case "description": return `${actor} changed the description.`;
    case "renamed": return `${actor} renamed the channel to #${metadata.name ?? ""}.`;
    case "archived": return `${actor} archived the channel.`;
    case "unarchived": return `${actor} unarchived the channel.`;
    case "discussion_started": return `${actor} started a discussion: ${metadata.title ?? ""}`;
    case "decision_proposed": return `${actor} proposed a decision: ${metadata.title ?? ""}`;
    // H5 slots (system lines): the work row replaces its own placeholder with one line.
    case "automation_post": return `Commons automation · ${metadata.ruleName ?? ""}: ${metadata.text ?? ""}`;
    // /H5 slots
    default: return `${actor} made a change.`;
  }
}

// Empty states (FRD, States and copy).
export const EMPTY_COPY = {
  channel: (name: string) => `This is the start of #${name}. Say hello, or run /poll to ask the team something.`,
  direct: (name: string) => `This is the start of your conversation with ${name}.`,
  self: "Notes to self. Drafts, links and /remind me live here.",
  browse: "No public channels yet. Create one for a topic your team talks about often.",
  scheduled: "Nothing scheduled. Use Send later next to Send.",
  reminders: "No reminders. Choose Remind me on any message, reply or decision.",
  devices: "Push is off on all your devices.",
} as const;

// Errors and notices (FRD, States and copy).
export const ERROR_COPY = {
  nameTaken: (name: string) => `#${name} is taken. Try another name.`,
  archivedSteward: "This channel is archived. Unarchive it to post.",
  archived: "This channel is archived.",
  managersOnly: "Only managers can create channels in this workspace.",
  channelMentionLimit: "@channel is limited to managers in channels with more than 50 people.",
  notInChannel: (person: string, channel: string) => `${person} isn't in #${channel}. Add them?`,
  cannotSee: (person: string) => `${person} can't see this conversation.`,
  privatePromote: (workspace: string) => `This decision and the quote will be visible to everyone in ${workspace}.`,
  sendFailed: "Not sent. Retry",
} as const;

// Why a scheduled message was not sent (FR-44).
export function scheduledFailureText(reason: ScheduledFailureReason, destination: string): string {
  switch (reason) {
    case "LEFT":
    case "REMOVED": return `Not sent: you're no longer in ${destination}.`;
    case "ARCHIVED": return "Not sent: the channel was archived.";
    case "DELETED": return "Not sent: the discussion was deleted.";
    default: return `Not sent: you can no longer post in ${destination}.`;
  }
}
