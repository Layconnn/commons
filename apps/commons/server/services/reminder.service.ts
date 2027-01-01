import type {
  CreateReminderInput,
  EditReminderInput,
  ListRemindersInput,
  ReminderItem,
  ReminderRefInput,
  SnoozeReminderInput,
} from "@repo/validators/scheduling";
import { REMINDER_MIN_AHEAD_MS, SCHEDULE_MAX_AHEAD_MS } from "@repo/validators/scheduling";

import type { Prisma } from "../../app/generated/prisma/client";
import { PENDING_REMINDERS_MAX } from "../../lib/realtime/limits";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { arm } from "../realtime/qstash";
import { canReadConversation } from "./conversation.access";
import { describeReminderTargets } from "./reminder.targets";
import { BOUND_TOLERANCE_MS } from "./schedule.service";
import { requireWorkspaceAction } from "./workspace.access";
import { WORKSPACE_ACTIONS } from "./workspace.permissions";
import { hasFullMember } from "../enterprise/membership";
import { notHeldWhere } from "../two-step/context";

// Reminders (real time FRD, F12, FR-45 to FR-47). Personal: only the owner
// lists, changes or hears about a reminder (FRD, Permissions). The due runner
// fires them (realtime-due.service); "Needs you" shows fired ones until Done.

type RequestContext = { requestId: string };

export const REMINDER_COPY = {
  tooSoon: "Pick a time at least a minute from now.",
  tooLate: "Pick a time within a year.",
  tooMany: `You have ${PENDING_REMINDERS_MAX} reminders waiting. Finish or delete one first.`,
  notFound: "Reminder not found.",
  itemNotFound: "That item isn't available.",
  noteNeeded: "Write what to remind you about.",
  finished: "This reminder is already done.",
} as const;

export function checkRemindAt(remindAt: Date, now: Date) {
  const ahead = remindAt.getTime() - now.getTime();
  if (Number.isNaN(ahead) || ahead < REMINDER_MIN_AHEAD_MS - BOUND_TOLERANCE_MS) throw new AppError("BAD_REQUEST", REMINDER_COPY.tooSoon);
  if (ahead > SCHEDULE_MAX_AHEAD_MS) throw new AppError("BAD_REQUEST", REMINDER_COPY.tooLate);
}

const reminderSelect = {
  id: true, workspaceId: true, note: true, remindAt: true, status: true, firedAt: true, snoozeCount: true, createdAt: true,
  messageId: true, commentId: true, discussionId: true, decisionId: true,
} satisfies Prisma.ReminderSelect;

type ReminderRow = Prisma.ReminderGetPayload<{ select: typeof reminderSelect }>;

export async function toReminderItems(userId: string, rows: ReminderRow[]): Promise<ReminderItem[]> {
  const views = await describeReminderTargets(userId, rows);
  return rows.map((row) => {
    const view = views.get(row.id);
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      note: row.note,
      remindAt: row.remindAt,
      status: row.status,
      firedAt: row.firedAt,
      snoozeCount: row.snoozeCount,
      target: view?.target ?? null,
      preview: view?.preview ?? null,
      accessible: view?.accessible ?? false,
      createdAt: row.createdAt,
    };
  });
}

async function itemById(userId: string, id: string): Promise<ReminderItem> {
  const row = await prisma.reminder.findUniqueOrThrow({ where: { id }, select: reminderSelect });
  const [item] = await toReminderItems(userId, [row]);
  return item!;
}

// The item must be in the workspace and visible to the member now (FR-45).
// A private conversation they cannot see reads as not found (NFR-2).
async function requireVisibleItem(userId: string, input: CreateReminderInput) {
  const missing = () => new AppError("NOT_FOUND", REMINDER_COPY.itemNotFound);
  if (input.messageId) {
    const message = await prisma.message.findFirst({ where: { id: input.messageId, workspaceId: input.workspaceId, deletedAt: null }, select: { conversationId: true } });
    if (!message || !(await canReadConversation(prisma, userId, message.conversationId))) throw missing();
  } else if (input.commentId) {
    if (!(await prisma.comment.findFirst({ where: { id: input.commentId, workspaceId: input.workspaceId }, select: { id: true } }))) throw missing();
  } else if (input.discussionId) {
    if (!(await prisma.discussion.findFirst({ where: { id: input.discussionId, workspaceId: input.workspaceId }, select: { id: true } }))) throw missing();
  } else if (input.decisionId) {
    if (!(await prisma.decision.findFirst({ where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true } }))) throw missing();
  }
}

async function armReminder(id: string, remindAt: Date) {
  if (await arm("reminder", id, remindAt)) {
    await prisma.reminder.updateMany({ where: { id, remindAt, status: "PENDING" }, data: { armedFor: remindAt } });
  }
}

const changed = (userId: string) => emitLive({ k: "reminder.changed", u: userId, by: userId });

async function own(userId: string, reminderId: string) {
  const row = await prisma.reminder.findFirst({
    where: { id: reminderId, userId, ...notHeldWhere(userId) },
    select: { id: true, status: true, note: true, messageId: true, commentId: true, discussionId: true, decisionId: true },
  });
  if (!row) throw new AppError("NOT_FOUND", REMINDER_COPY.notFound);
  return row;
}

// Done and Snooze also clear the reminder's notification, so the bell and
// "Needs you" agree.
async function clearReminderNotifications(userId: string, reminderId: string) {
  await prisma.notification.updateMany({
    where: { recipientUserId: userId, type: "REMINDER_DUE", readAt: null, metadata: { path: ["reminderId"], equals: reminderId } },
    data: { readAt: new Date() },
  });
}

export const reminderService = {
  // FR-45: 1 minute to a year ahead, about one visible item or free-standing
  // with a note, at most 200 waiting per member.
  async create(userId: string, input: CreateReminderInput, context: RequestContext, now = new Date()): Promise<ReminderItem> {
    checkRemindAt(input.remindAt, now);
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, context.requestId);
    await requireVisibleItem(userId, input);
    const pending = await prisma.reminder.count({ where: { userId, status: "PENDING" } });
    if (pending >= PENDING_REMINDERS_MAX) throw new AppError("BAD_REQUEST", REMINDER_COPY.tooMany);
    const created = await prisma.reminder.create({
      data: {
        workspaceId: input.workspaceId,
        userId,
        note: input.note ?? null,
        remindAt: input.remindAt,
        messageId: input.messageId ?? null,
        commentId: input.commentId ?? null,
        discussionId: input.discussionId ?? null,
        decisionId: input.decisionId ?? null,
      },
      select: { id: true },
    });
    await armReminder(created.id, input.remindAt);
    changed(userId);
    return itemById(userId, created.id);
  },

  // FR-47: upcoming reminders and fired ones not yet done, across workspaces
  // the member still belongs to.
  async list(userId: string, input: ListRemindersInput): Promise<ReminderItem[]> {
    const statuses = input.state === "UPCOMING" ? (["PENDING"] as const) : input.state === "FIRED" ? (["FIRED"] as const) : (["PENDING", "FIRED"] as const);
    const rows = await prisma.reminder.findMany({
      where: { userId, status: { in: [...statuses] }, workspace: { members: hasFullMember(userId) } },
      orderBy: [{ remindAt: "asc" }, { id: "asc" }],
      take: PENDING_REMINDERS_MAX,
      select: reminderSelect,
    });
    return toReminderItems(userId, rows);
  },

  // FR-47: time and note. A new time makes a fired reminder wait again.
  async edit(userId: string, input: EditReminderInput, now = new Date()): Promise<ReminderItem> {
    const current = await own(userId, input.reminderId);
    if (current.status === "DONE" || current.status === "CANCELLED") throw new AppError("CONFLICT", REMINDER_COPY.finished);
    if (input.remindAt) checkRemindAt(input.remindAt, now);
    const hasItem = Boolean(current.messageId || current.commentId || current.discussionId || current.decisionId);
    if (input.note === null && !hasItem) throw new AppError("BAD_REQUEST", REMINDER_COPY.noteNeeded);
    const updated = await prisma.reminder.updateMany({
      where: { id: input.reminderId, userId, status: { in: ["PENDING", "FIRED"] } },
      data: {
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.remindAt ? { remindAt: input.remindAt, status: "PENDING" as const, firedAt: null, armedFor: null } : {}),
      },
    });
    if (!updated.count) throw new AppError("CONFLICT", REMINDER_COPY.finished);
    if (input.remindAt) {
      await clearReminderNotifications(userId, input.reminderId);
      await armReminder(input.reminderId, input.remindAt);
    }
    changed(userId);
    return itemById(userId, input.reminderId);
  },

  // FR-46: Done removes the "Needs you" item for good.
  async done(userId: string, input: ReminderRefInput): Promise<{ done: true }> {
    await own(userId, input.reminderId);
    const updated = await prisma.reminder.updateMany({
      where: { id: input.reminderId, userId, status: { in: ["PENDING", "FIRED"] } },
      data: { status: "DONE", doneAt: new Date() },
    });
    if (!updated.count) throw new AppError("CONFLICT", REMINDER_COPY.finished);
    await clearReminderNotifications(userId, input.reminderId);
    changed(userId);
    return { done: true };
  },

  // FR-46: Snooze moves it to the chosen time and removes the item until then;
  // the new time fires again (a new dedupe key).
  async snooze(userId: string, input: SnoozeReminderInput, now = new Date()): Promise<ReminderItem> {
    await own(userId, input.reminderId);
    checkRemindAt(input.until, now);
    const updated = await prisma.reminder.updateMany({
      where: { id: input.reminderId, userId, status: { in: ["PENDING", "FIRED"] } },
      data: { status: "PENDING", remindAt: input.until, firedAt: null, armedFor: null, snoozeCount: { increment: 1 } },
    });
    if (!updated.count) throw new AppError("CONFLICT", REMINDER_COPY.finished);
    await clearReminderNotifications(userId, input.reminderId);
    await armReminder(input.reminderId, input.until);
    changed(userId);
    return itemById(userId, input.reminderId);
  },

  async delete(userId: string, input: ReminderRefInput): Promise<{ deleted: true }> {
    const removed = await prisma.reminder.deleteMany({ where: { id: input.reminderId, userId, ...notHeldWhere(userId) } });
    if (!removed.count) throw new AppError("NOT_FOUND", REMINDER_COPY.notFound);
    await clearReminderNotifications(userId, input.reminderId);
    changed(userId);
    return { deleted: true };
  },
};
