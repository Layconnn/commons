import { z } from "zod";

import { timeZoneSchema } from "./preferences";

const id = z.string().cuid();

// Presence, do not disturb, status and typing (real time FRD, FR-30 to FR-34).
// What a tab reports: active (visible and used recently), idle, or hidden.
export const PRESENCE_REPORTS = ["active", "idle", "hidden"] as const;
export type PresenceReport = (typeof PRESENCE_REPORTS)[number];
// What others see (FR-30, FR-31).
export const PRESENCE_STATES = ["active", "away", "dnd"] as const;
export type PresenceStateValue = (typeof PRESENCE_STATES)[number];

export const STATUS_TEXT_MAX = 100;
// Status expiry choices (FRD, States and copy).
export const STATUS_CLEAR_AFTER = ["30m", "1h", "4h", "today", "week", "never"] as const;
export type StatusClearAfter = (typeof STATUS_CLEAR_AFTER)[number];
export const STATUS_CLEAR_LABELS: Record<StatusClearAfter, string> = {
  "30m": "30 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  today: "Today",
  week: "This week",
  never: "Don't clear",
};

// Presence data on Ably's ws: channels is only { s }; anything else is ignored.
export const presenceDataSchema = z.object({ s: z.enum(["active", "idle"]) }).strict();

// One emoji (a grapheme of up to 16 code units, such as a flag or a ZWJ sequence).
const emoji = z.string().trim().min(1).max(16).refine((value) => !/[\p{L}\p{N}]/u.test(value), "Choose an emoji.");

export const setPresenceInputSchema = z.object({ state: z.enum(PRESENCE_REPORTS) });

export const presenceListInputSchema = z.object({ workspaceId: id });

export const presenceStatusesInputSchema = z.object({ workspaceId: id });

export const setStatusInputSchema = z.object({
  emoji: emoji.optional(),
  text: z.string().trim().min(1, "Write a status.").max(STATUS_TEXT_MAX, `Keep it under ${STATUS_TEXT_MAX} characters.`),
  clearAfter: z.enum(STATUS_CLEAR_AFTER),
  // "Today" and "This week" end in the member's own time zone.
  timeZone: timeZoneSchema,
});

// null ends do not disturb now (FR-31).
export const setDndInputSchema = z.object({ until: z.coerce.date().nullable() });

export const setAwayInputSchema = z.object({ away: z.boolean() });

export const typingInputSchema = z.object({ workspaceId: id, conversationId: id });

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

// The local driver's view of a member (Ably presence gives the same in production).
export type PresenceState = {
  userId: string;
  state: PresenceStateValue;
};

export type MemberStatus = {
  userId: string;
  statusEmoji: string | null;
  statusText: string | null;
  statusExpiresAt: Date | null;
  dndUntil: Date | null;
  setAway: boolean;
};

export type SetPresenceInput = z.infer<typeof setPresenceInputSchema>;
export type PresenceListInput = z.infer<typeof presenceListInputSchema>;
export type PresenceStatusesInput = z.infer<typeof presenceStatusesInputSchema>;
export type SetStatusInput = z.infer<typeof setStatusInputSchema>;
export type SetDndInput = z.infer<typeof setDndInputSchema>;
export type SetAwayInput = z.infer<typeof setAwayInputSchema>;
export type TypingInput = z.infer<typeof typingInputSchema>;
