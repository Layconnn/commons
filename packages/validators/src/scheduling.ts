import { z } from "zod";

import { MESSAGE_MAX } from "./message";
import { timeZoneSchema } from "./preferences";

const id = z.string().cuid();

// Send later and reminders (real time FRD, FR-41 to FR-47).
export const SCHEDULED_STATUSES = ["PENDING", "SENT", "CANCELLED", "FAILED"] as const;
export type ScheduledStatus = (typeof SCHEDULED_STATUSES)[number];
export const SCHEDULED_FAILURE_REASONS = ["LEFT", "REMOVED", "ARCHIVED", "DELETED", "NO_ACCESS"] as const;
export type ScheduledFailureReason = (typeof SCHEDULED_FAILURE_REASONS)[number];
export const REMINDER_STATUSES = ["PENDING", "FIRED", "DONE", "CANCELLED"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

// Time bounds, checked on the server against its clock.
export const SCHEDULE_MIN_AHEAD_MS = 2 * 60 * 1000;
export const REMINDER_MIN_AHEAD_MS = 60 * 1000;
export const SCHEDULE_MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
export const REMINDER_NOTE_MAX = 300;

const body = z.string().max(MESSAGE_MAX).refine((value) => value.trim().length > 0, "Write a message.");

// ---------------------------------------------------------------------------
// schedule router (FR-41 to FR-44)
// ---------------------------------------------------------------------------

export const createScheduledInputSchema = z.object({
  workspaceId: id,
  conversationId: id.optional(),
  discussionId: id.optional(),
  parentCommentId: id.optional(),
  body,
  sendAt: z.coerce.date(),
  timeZone: timeZoneSchema,
}).refine((value) => Boolean(value.conversationId) !== Boolean(value.discussionId), { message: "Choose where to send it.", path: ["conversationId"] })
  .refine((value) => !value.parentCommentId || Boolean(value.discussionId), { message: "A reply needs its discussion.", path: ["parentCommentId"] });

export const listScheduledInputSchema = z.object({
  // Pending first; failed ones stay until dismissed or rescheduled (FR-44).
  status: z.enum(["PENDING", "FAILED", "ALL"]).default("ALL"),
});

export const editScheduledInputSchema = z.object({
  scheduledId: id,
  body: body.optional(),
  sendAt: z.coerce.date().optional(),
  timeZone: timeZoneSchema.optional(),
}).refine((value) => value.body !== undefined || value.sendAt !== undefined, { message: "Choose something to change." });

export const scheduledRefInputSchema = z.object({ scheduledId: id });

// ---------------------------------------------------------------------------
// reminder router (FR-45 to FR-47)
// ---------------------------------------------------------------------------

const note = z.string().trim().min(1).max(REMINDER_NOTE_MAX, `Keep the note under ${REMINDER_NOTE_MAX} characters.`);

export const createReminderInputSchema = z.object({
  workspaceId: id,
  remindAt: z.coerce.date(),
  note: note.optional(),
  // At most one item; a free-standing reminder needs a note (FR-45).
  messageId: id.optional(),
  commentId: id.optional(),
  discussionId: id.optional(),
  decisionId: id.optional(),
}).superRefine((value, ctx) => {
  const items = [value.messageId, value.commentId, value.discussionId, value.decisionId].filter(Boolean).length;
  if (items > 1) ctx.addIssue({ code: "custom", path: ["messageId"], message: "A reminder is about one item." });
  if (items === 0 && !value.note) ctx.addIssue({ code: "custom", path: ["note"], message: "Write what to remind you about." });
});

export const listRemindersInputSchema = z.object({
  state: z.enum(["UPCOMING", "FIRED", "ALL"]).default("ALL"),
});

export const editReminderInputSchema = z.object({
  reminderId: id,
  remindAt: z.coerce.date().optional(),
  note: note.nullable().optional(),
}).refine((value) => value.remindAt !== undefined || value.note !== undefined, { message: "Choose something to change." });

export const reminderRefInputSchema = z.object({ reminderId: id });

export const snoozeReminderInputSchema = z.object({
  reminderId: id,
  until: z.coerce.date(),
});

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

export type ScheduledDestination =
  | { kind: "conversation"; conversationId: string; label: string }
  | { kind: "discussion"; discussionId: string; parentCommentId: string | null; label: string };

export type ScheduledItem = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  body: string;
  sendAt: Date;
  timeZone: string;
  status: ScheduledStatus;
  failureReason: ScheduledFailureReason | null;
  destination: ScheduledDestination;
  sentMessageId: string | null;
  sentCommentId: string | null;
  createdAt: Date;
};

export type ReminderTarget =
  | { kind: "message"; id: string; conversationId: string | null }
  | { kind: "comment"; id: string; discussionId: string | null }
  | { kind: "discussion"; id: string }
  | { kind: "decision"; id: string };

export type ReminderItem = {
  id: string;
  workspaceId: string;
  note: string | null;
  remindAt: Date;
  status: ReminderStatus;
  firedAt: Date | null;
  snoozeCount: number;
  // What it is about, and its first line when the reader can still see it.
  target: ReminderTarget | null;
  preview: string | null;
  // False when the item was deleted or the owner lost access (FR-46).
  accessible: boolean;
  createdAt: Date;
};

export type CreateScheduledInput = z.infer<typeof createScheduledInputSchema>;
export type ListScheduledInput = z.infer<typeof listScheduledInputSchema>;
export type EditScheduledInput = z.infer<typeof editScheduledInputSchema>;
export type ScheduledRefInput = z.infer<typeof scheduledRefInputSchema>;
export type CreateReminderInput = z.infer<typeof createReminderInputSchema>;
export type ListRemindersInput = z.infer<typeof listRemindersInputSchema>;
export type EditReminderInput = z.infer<typeof editReminderInputSchema>;
export type ReminderRefInput = z.infer<typeof reminderRefInputSchema>;
export type SnoozeReminderInput = z.infer<typeof snoozeReminderInputSchema>;
