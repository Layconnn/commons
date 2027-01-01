import type { ScheduledFailureReason } from "@repo/validators/scheduling";

import { Prisma } from "../../app/generated/prisma/client";
import { scheduledFailureText } from "../../lib/realtime/labels";
import { prisma } from "../db/prisma";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { arm, QSTASH_WINDOW_MS, type DueKind } from "../realtime/qstash";
import { commentService } from "./comment.service";
import { messageService } from "./message.service";
import { notificationService } from "./notification.service";
import { pollService } from "./poll.service";
import { describeReminderTargets, NO_ACCESS_COPY, reminderTitle } from "./reminder.targets";
import { canPerformWorkspaceAction, WORKSPACE_ACTIONS } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";

// The due runner (real time TDD, Background work; FRD FR-43, FR-44, FR-46,
// NFR-6). QStash calls runDueItem at each item's time; the 5-minute sweep
// calls runDue for anything overdue and arms what comes within QStash's
// 7-day window. Every item is claimed in its own transaction with
// SELECT ... FOR UPDATE SKIP LOCKED where it is still pending and due, so a
// call repeated by QStash, the sweep, or both at once has one result. A
// stale call (the item was edited to a later time, sent or cancelled) finds
// nothing to claim and does nothing.

// QStash may call a moment early.
export const DUE_EARLY_MS = 5_000;
const PAGE = 50;
const ARM_PAGE = 100;

export type DueOutcome = "sent" | "failed" | "fired" | "closed" | "skipped";

type Claimed = {
  id: string; workspaceId: string; authorId: string; body: string; timeZone: string;
  conversationId: string | null; discussionId: string | null; parentCommentId: string | null;
};

const epoch = (date: Date) => Math.floor(date.getTime() / 1000);

// Why the author can no longer post where they scheduled (FR-44), or null.
async function failureReason(tx: Prisma.TransactionClient, item: Claimed): Promise<{ reason: ScheduledFailureReason; destination: string } | null> {
  const role = (await tx.workspaceMember.findFirst({ where: fullMemberWhere(item.workspaceId, item.authorId), select: { role: true } }))?.role;
  if (item.conversationId) {
    const conversation = await tx.conversation.findUnique({
      where: { id: item.conversationId },
      select: { kind: true, name: true, archivedAt: true, members: { where: { userId: item.authorId }, select: { userId: true } } },
    });
    const destination = conversation?.name ? `#${conversation.name}` : "this conversation";
    if (!conversation) return { reason: "DELETED", destination };
    if (!role) return { reason: "REMOVED", destination };
    if (!conversation.members.length) return { reason: "LEFT", destination };
    if (conversation.archivedAt) return { reason: "ARCHIVED", destination };
    return null;
  }
  const discussion = await tx.discussion.findFirst({ where: { id: item.discussionId ?? "", workspaceId: item.workspaceId }, select: { title: true } });
  const destination = discussion ? `“${discussion.title}”` : "the discussion";
  if (!discussion) return { reason: "DELETED", destination };
  if (!role) return { reason: "REMOVED", destination };
  if (!canPerformWorkspaceAction(role, WORKSPACE_ACTIONS.CREATE_COMMENT)) return { reason: "NO_ACCESS", destination };
  return null;
}

// Delivers one scheduled message, once (FR-43). force skips the due check
// (Send now); authorId limits it to the author's own.
export async function deliverScheduled(id: string, options: { now: Date; force?: boolean; authorId?: string }): Promise<{ outcome: "sent" | "failed" | "skipped" }> {
  const dueBefore = new Date(options.now.getTime() + DUE_EARLY_MS);
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ScheduledMessage"
      WHERE "id" = ${id} AND "status" = 'PENDING'
        ${options.force ? Prisma.empty : Prisma.sql`AND "sendAt" <= ${dueBefore}::timestamp`}
        ${options.authorId ? Prisma.sql`AND "authorId" = ${options.authorId}` : Prisma.empty}
      FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return { outcome: "skipped" as const };
    const item = await tx.scheduledMessage.findUniqueOrThrow({
      where: { id },
      select: { id: true, workspaceId: true, authorId: true, body: true, timeZone: true, conversationId: true, discussionId: true, parentCommentId: true },
    });
    const failure = await failureReason(tx, item);
    if (failure) {
      await tx.scheduledMessage.update({ where: { id }, data: { status: "FAILED", failureReason: failure.reason } });
      return { outcome: "failed" as const, item, failure };
    }
    if (item.conversationId) {
      // Posted as if sent now, by the author, in this transaction; the nonce
      // makes a second attempt return the same message (NFR-12).
      const message = await messageService.send(
        item.authorId,
        { workspaceId: item.workspaceId, conversationId: item.conversationId, body: item.body, kind: "USER", clientNonce: `scheduled:${item.id}` },
        { tx, scheduledMessageId: item.id },
      );
      await tx.scheduledMessage.update({ where: { id }, data: { status: "SENT", sentMessageId: message.id } });
      return { outcome: "sent" as const, item };
    }
    // Discussion replies go through the comment service (its own
    // transaction, notifications and activity) while this row stays locked.
    // The idempotency key returns the same reply if this transaction is
    // retried after the reply was written. A reply whose parent is gone is
    // posted to the discussion instead.
    const parent = item.parentCommentId
      ? await tx.comment.findFirst({ where: { id: item.parentCommentId, discussionId: item.discussionId ?? "" }, select: { id: true } })
      : null;
    const comment = await commentService.create(
      item.authorId,
      { discussionId: item.discussionId!, ...(parent ? { parentCommentId: parent.id } : {}), body: item.body, idempotencyKey: `scheduled-${item.id}` },
      { requestId: `scheduled-${item.id}` },
    );
    await tx.scheduledMessage.update({ where: { id }, data: { status: "SENT", sentCommentId: comment.id } });
    return { outcome: "sent" as const, item };
  }, { maxWait: 10_000, timeout: 30_000 });

  if (result.outcome === "skipped") return result;
  emitLive({ k: "schedule.changed", u: result.item.authorId });
  if (result.outcome === "failed" && "failure" in result && result.failure) {
    await notificationService.enqueueDirect({
      actorUserId: result.item.authorId,
      workspaceId: result.item.workspaceId,
      type: "SCHEDULED_SEND_FAILED",
      recipientUserIds: [result.item.authorId],
      message: scheduledFailureText(result.failure.reason, result.failure.destination),
      dedupeKey: `scheduled:${result.item.id}`,
      metadata: { scheduledId: result.item.id, reason: result.failure.reason },
    });
  }
  return { outcome: result.outcome };
}

// Fires one reminder, once per time (FR-46): a snooze moves remindAt, so the
// dedupe key reminder:<id>:<remindAt epoch> lets it fire again.
export async function fireReminder(id: string, now: Date): Promise<{ outcome: "fired" | "skipped" }> {
  const dueBefore = new Date(now.getTime() + DUE_EARLY_MS);
  const claimed = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Reminder" WHERE "id" = ${id} AND "status" = 'PENDING' AND "remindAt" <= ${dueBefore}::timestamp
      FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return null;
    return tx.reminder.update({
      where: { id },
      data: { status: "FIRED", firedAt: now },
      select: { id: true, workspaceId: true, userId: true, note: true, remindAt: true, messageId: true, commentId: true, discussionId: true, decisionId: true },
    });
  });
  if (!claimed) return { outcome: "skipped" };
  const view = (await describeReminderTargets(claimed.userId, [claimed])).get(claimed.id);
  const title = reminderTitle(claimed.note, view);
  const lostAccess = Boolean(view?.target && !view.accessible);
  await notificationService.enqueueDirect({
    actorUserId: claimed.userId,
    workspaceId: claimed.workspaceId,
    type: "REMINDER_DUE",
    recipientUserIds: [claimed.userId],
    message: lostAccess && claimed.note ? `Reminder: ${claimed.note}. ${NO_ACCESS_COPY}` : `Reminder: ${title}`,
    dedupeKey: `reminder:${claimed.id}:${epoch(claimed.remindAt)}`,
    conversationId: view?.links.conversationId ?? null,
    messageId: view?.links.messageId ?? null,
    discussionId: view?.links.discussionId ?? null,
    commentId: view?.links.commentId ?? null,
    metadata: { reminderId: claimed.id, decisionId: view?.links.decisionId ?? null },
  });
  emitLive({ k: "reminder.changed", u: claimed.userId });
  return { outcome: "fired" };
}

// Poll closing belongs to the poll service (row 6); the lock keeps two
// runners from closing the same poll at once.
async function closePoll(id: string, now: Date): Promise<{ outcome: "closed" | "skipped" }> {
  const closed = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Poll" WHERE "id" = ${id} AND "closedAt" IS NULL AND "closesAt" <= ${new Date(now.getTime() + DUE_EARLY_MS)}::timestamp
      FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return false;
    return pollService.closeDue(tx, id, now);
  });
  return { outcome: closed ? "closed" : "skipped" };
}

export async function runDueItem(kind: DueKind, id: string, now = new Date()): Promise<{ outcome: DueOutcome }> {
  if (kind === "message") return deliverScheduled(id, { now });
  if (kind === "reminder") return fireReminder(id, now);
  return closePoll(id, now);
}

type DueRow = { id: string; due: Date };

// One kind's overdue items, a page at a time in due order, each tried once
// per run (an item that fails to deliver is retried by the next sweep).
async function overduePage(kind: DueKind, dueBefore: Date, after: DueRow | null): Promise<DueRow[]> {
  if (kind === "message") {
    const rows = await prisma.scheduledMessage.findMany({
      where: { status: "PENDING", sendAt: { lte: dueBefore }, ...(after ? { OR: [{ sendAt: { gt: after.due } }, { sendAt: after.due, id: { gt: after.id } }] } : {}) },
      orderBy: [{ sendAt: "asc" }, { id: "asc" }], take: PAGE, select: { id: true, sendAt: true },
    });
    return rows.map((row) => ({ id: row.id, due: row.sendAt }));
  }
  if (kind === "reminder") {
    const rows = await prisma.reminder.findMany({
      where: { status: "PENDING", remindAt: { lte: dueBefore }, ...(after ? { OR: [{ remindAt: { gt: after.due } }, { remindAt: after.due, id: { gt: after.id } }] } : {}) },
      orderBy: [{ remindAt: "asc" }, { id: "asc" }], take: PAGE, select: { id: true, remindAt: true },
    });
    return rows.map((row) => ({ id: row.id, due: row.remindAt }));
  }
  const rows = await prisma.poll.findMany({
    where: { closedAt: null, closesAt: { lte: dueBefore }, ...(after ? { OR: [{ closesAt: { gt: after.due } }, { closesAt: after.due, id: { gt: after.id } }] } : {}) },
    orderBy: [{ closesAt: "asc" }, { id: "asc" }], take: PAGE, select: { id: true, closesAt: true },
  });
  return rows.map((row) => ({ id: row.id, due: row.closesAt! }));
}

async function* overdue(kind: DueKind, now: Date): AsyncGenerator<DueRow> {
  const dueBefore = new Date(now.getTime() + DUE_EARLY_MS);
  let after: DueRow | null = null;
  for (;;) {
    const rows = await overduePage(kind, dueBefore, after);
    for (const row of rows) yield row;
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1]!;
  }
}

// Pending items due within QStash's window whose arming does not match their
// due time (never armed, refused, or edited). The comparison of two columns
// is SQL; the times are read back through Prisma so they match exactly.
async function unarmed(kind: DueKind, now: Date): Promise<DueRow[]> {
  const horizon = new Date(now.getTime() + QSTASH_WINDOW_MS);
  if (kind === "message") {
    const ids = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "ScheduledMessage" WHERE "status" = 'PENDING' AND "sendAt" > ${now}::timestamp AND "sendAt" <= ${horizon}::timestamp AND "armedFor" IS DISTINCT FROM "sendAt" ORDER BY "sendAt" LIMIT ${ARM_PAGE}`;
    const rows = await prisma.scheduledMessage.findMany({ where: { id: { in: ids.map((row) => row.id) } }, orderBy: { sendAt: "asc" }, select: { id: true, sendAt: true } });
    return rows.map((row) => ({ id: row.id, due: row.sendAt }));
  }
  if (kind === "reminder") {
    const ids = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Reminder" WHERE "status" = 'PENDING' AND "remindAt" > ${now}::timestamp AND "remindAt" <= ${horizon}::timestamp AND "armedFor" IS DISTINCT FROM "remindAt" ORDER BY "remindAt" LIMIT ${ARM_PAGE}`;
    const rows = await prisma.reminder.findMany({ where: { id: { in: ids.map((row) => row.id) } }, orderBy: { remindAt: "asc" }, select: { id: true, remindAt: true } });
    return rows.map((row) => ({ id: row.id, due: row.remindAt }));
  }
  const ids = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Poll" WHERE "closedAt" IS NULL AND "closesAt" > ${now}::timestamp AND "closesAt" <= ${horizon}::timestamp AND "armedFor" IS DISTINCT FROM "closesAt" ORDER BY "closesAt" LIMIT ${ARM_PAGE}`;
  const rows = await prisma.poll.findMany({ where: { id: { in: ids.map((row) => row.id) } }, orderBy: { closesAt: "asc" }, select: { id: true, closesAt: true } });
  return rows.map((row) => ({ id: row.id, due: row.closesAt! }));
}

async function markArmed(kind: DueKind, id: string, due: Date) {
  if (kind === "message") await prisma.scheduledMessage.updateMany({ where: { id, sendAt: due, status: "PENDING" }, data: { armedFor: due } });
  else if (kind === "reminder") await prisma.reminder.updateMany({ where: { id, remindAt: due, status: "PENDING" }, data: { armedFor: due } });
  else await prisma.poll.updateMany({ where: { id, closesAt: due, closedAt: null }, data: { armedFor: due } });
}

export type DueRun = { done: boolean; sent: number; failed: number; fired: number; closed: number; errors: number; armed: number };

const KINDS: DueKind[] = ["message", "reminder", "poll"];

// The sweep (TDD, Background work): everything overdue, then arming, until
// the deadline. done is false when time ran out, so the workflow calls again.
export async function runDue(now = new Date(), deadline = Date.now() + 45_000): Promise<DueRun> {
  const run: DueRun = { done: false, sent: 0, failed: 0, fired: 0, closed: 0, errors: 0, armed: 0 };
  for (const kind of KINDS) {
    for await (const row of overdue(kind, now)) {
      if (Date.now() >= deadline) return run;
      try {
        const { outcome } = await runDueItem(kind, row.id, now);
        if (outcome !== "skipped") run[outcome] += 1;
      } catch (error) {
        run.errors += 1;
        captureError(error, { area: "realtime-due", kind });
      }
    }
  }
  for (const kind of KINDS) {
    if (Date.now() >= deadline) return run;
    // One page per kind per run; a refusal (no QStash, daily limit) stops
    // arming that kind until the next sweep.
    for (const row of await unarmed(kind, now)) {
      if (Date.now() >= deadline) return run;
      if (!(await arm(kind, row.id, row.due, now))) break;
      await markArmed(kind, row.id, row.due);
      run.armed += 1;
    }
  }
  run.done = true;
  return run;
}
