import type {
  CreateScheduledInput,
  EditScheduledInput,
  ListScheduledInput,
  ScheduledFailureReason,
  ScheduledItem,
  ScheduledRefInput,
} from "@repo/validators/scheduling";
import { SCHEDULE_MAX_AHEAD_MS, SCHEDULE_MIN_AHEAD_MS } from "@repo/validators/scheduling";

import type { Prisma } from "../../app/generated/prisma/client";
import { conversationLabel } from "../../lib/realtime/labels";
import { PENDING_SCHEDULED_MAX } from "../../lib/realtime/limits";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { arm } from "../realtime/qstash";
import { requireConversation } from "./conversation.access";
import { actorLabel } from "./decision-record";
import { deliverScheduled } from "./realtime-due.service";
import { requireWorkspaceAction } from "./workspace.access";
import { WORKSPACE_ACTIONS } from "./workspace.permissions";
import { notHeldWhere } from "../two-step/context";

// Send later (real time FRD, F11, FR-41 to FR-44). A scheduled message is the
// author's own: nobody else can list, change or send it (FRD, Permissions).
// Postgres holds it; QStash is asked to call the due runner at its time when
// it is within 7 days, and the 5-minute sweep catches everything else.

type RequestContext = { requestId: string };

// A pick a few seconds under the bound (the request took time) still counts.
export const BOUND_TOLERANCE_MS = 15_000;

export const SCHEDULE_COPY = {
  tooSoon: "Pick a time at least 2 minutes from now.",
  tooLate: "Pick a time within a year.",
  tooMany: `You have ${PENDING_SCHEDULED_MAX} messages scheduled. Send or cancel one first.`,
  notFound: "Scheduled message not found.",
  alreadySent: "This message was already sent.",
  notPending: "This message is no longer scheduled.",
  replyNotFound: "That reply is no longer in the discussion.",
  discussionNotFound: "Discussion not found.",
} as const;

export function checkSendAt(sendAt: Date, now: Date) {
  const ahead = sendAt.getTime() - now.getTime();
  if (Number.isNaN(ahead) || ahead < SCHEDULE_MIN_AHEAD_MS - BOUND_TOLERANCE_MS) throw new AppError("BAD_REQUEST", SCHEDULE_COPY.tooSoon);
  if (ahead > SCHEDULE_MAX_AHEAD_MS) throw new AppError("BAD_REQUEST", SCHEDULE_COPY.tooLate);
}

export const scheduledSelect = {
  id: true, workspaceId: true, authorId: true, body: true, sendAt: true, timeZone: true, status: true, failureReason: true,
  conversationId: true, discussionId: true, parentCommentId: true, sentMessageId: true, sentCommentId: true, createdAt: true,
  workspace: { select: { name: true } },
  conversation: {
    select: {
      kind: true, name: true,
      members: { select: { userId: true, membership: { select: { user: { select: { name: true, username: true } } } } }, take: 12 },
    },
  },
} satisfies Prisma.ScheduledMessageSelect;

type ScheduledRow = Prisma.ScheduledMessageGetPayload<{ select: typeof scheduledSelect }>;

// Destination labels: "#design", "Ada Lovelace", or the discussion's title
// ("Reply in …" for a reply). A discussion that is gone reads "A deleted discussion".
export async function toScheduledItems(rows: ScheduledRow[]): Promise<ScheduledItem[]> {
  const discussionIds = [...new Set(rows.map((row) => row.discussionId).filter((id): id is string => Boolean(id)))];
  const discussions = discussionIds.length
    ? await prisma.discussion.findMany({ where: { id: { in: discussionIds } }, select: { id: true, title: true } })
    : [];
  const titles = new Map(discussions.map((discussion) => [discussion.id, discussion.title]));
  return rows.map((row) => {
    const base = {
      id: row.id,
      workspaceId: row.workspaceId,
      workspaceName: row.workspace.name,
      body: row.body,
      sendAt: row.sendAt,
      timeZone: row.timeZone,
      status: row.status,
      failureReason: (row.failureReason as ScheduledFailureReason | null) ?? null,
      sentMessageId: row.sentMessageId,
      sentCommentId: row.sentCommentId,
      createdAt: row.createdAt,
    };
    if (row.conversationId) {
      const people = (row.conversation?.members ?? []).map((member) => ({ userId: member.userId, label: member.membership.user ? actorLabel(member.membership.user) : "Former member" }));
      const self = people.find((person) => person.userId === row.authorId) ?? null;
      const label = row.conversation
        ? conversationLabel({ kind: row.conversation.kind, name: row.conversation.name, others: people.filter((person) => person.userId !== row.authorId), self })
        : "A conversation";
      return { ...base, destination: { kind: "conversation" as const, conversationId: row.conversationId, label } };
    }
    const title = titles.get(row.discussionId ?? "") ?? "A deleted discussion";
    return {
      ...base,
      destination: {
        kind: "discussion" as const,
        discussionId: row.discussionId ?? "",
        parentCommentId: row.parentCommentId,
        label: row.parentCommentId ? `Reply in ${title}` : title,
      },
    };
  });
}

async function itemById(id: string): Promise<ScheduledItem> {
  const row = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id }, select: scheduledSelect });
  const [item] = await toScheduledItems([row]);
  return item!;
}

// Asks QStash to call the runner at the new time; a refusal leaves armedFor
// null for the sweep.
async function armScheduled(id: string, sendAt: Date) {
  if (await arm("message", id, sendAt)) {
    await prisma.scheduledMessage.updateMany({ where: { id, sendAt, status: "PENDING" }, data: { armedFor: sendAt } });
  }
}

const changed = (userId: string) => emitLive({ k: "schedule.changed", u: userId, by: userId });

// The caller's own scheduled message, or NOT_FOUND (never someone else's).
async function own(userId: string, scheduledId: string) {
  const row = await prisma.scheduledMessage.findFirst({ where: { id: scheduledId, authorId: userId, ...notHeldWhere(userId) }, select: { id: true, status: true, conversationId: true } });
  if (!row) throw new AppError("NOT_FOUND", SCHEDULE_COPY.notFound);
  return row;
}

function refuseNotPending(status: string): never {
  throw new AppError("CONFLICT", status === "SENT" ? SCHEDULE_COPY.alreadySent : SCHEDULE_COPY.notPending);
}

export const scheduleService = {
  // FR-41: the destination must accept the author's post now; the time is 2
  // minutes to a year ahead; at most 100 pending per member.
  async create(userId: string, input: CreateScheduledInput, context: RequestContext, now = new Date()): Promise<ScheduledItem> {
    checkSendAt(input.sendAt, now);
    if (input.conversationId) {
      await requireConversation(prisma, userId, input.conversationId, "post", { workspaceId: input.workspaceId });
    } else {
      const discussion = await prisma.discussion.findFirst({ where: { id: input.discussionId, workspaceId: input.workspaceId }, select: { id: true } });
      if (!discussion) throw new AppError("NOT_FOUND", SCHEDULE_COPY.discussionNotFound);
      await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.CREATE_COMMENT, context.requestId);
      if (input.parentCommentId) {
        const parent = await prisma.comment.findFirst({ where: { id: input.parentCommentId, discussionId: discussion.id }, select: { id: true } });
        if (!parent) throw new AppError("NOT_FOUND", SCHEDULE_COPY.replyNotFound);
      }
    }
    const pending = await prisma.scheduledMessage.count({ where: { authorId: userId, status: "PENDING" } });
    if (pending >= PENDING_SCHEDULED_MAX) throw new AppError("BAD_REQUEST", SCHEDULE_COPY.tooMany);
    const created = await prisma.scheduledMessage.create({
      data: {
        workspaceId: input.workspaceId,
        authorId: userId,
        conversationId: input.conversationId ?? null,
        discussionId: input.discussionId ?? null,
        parentCommentId: input.parentCommentId ?? null,
        body: input.body,
        sendAt: input.sendAt,
        timeZone: input.timeZone,
      },
      select: { id: true },
    });
    await armScheduled(created.id, input.sendAt);
    changed(userId);
    return itemById(created.id);
  },

  // FR-42, FR-44: pending messages by time, and failed ones (kept until
  // dismissed so the text can be copied or rescheduled).
  async list(userId: string, input: ListScheduledInput): Promise<ScheduledItem[]> {
    const statuses = input.status === "ALL" ? (["PENDING", "FAILED"] as const) : [input.status];
    const rows = await prisma.scheduledMessage.findMany({
      where: { authorId: userId, status: { in: [...statuses] }, ...notHeldWhere(userId) },
      orderBy: [{ sendAt: "asc" }, { id: "asc" }],
      take: PENDING_SCHEDULED_MAX * 2,
      select: scheduledSelect,
    });
    return toScheduledItems(rows);
  },

  // FR-42: text and time, while still pending. A new time is armed again;
  // the stale QStash call finds the item not yet due and does nothing.
  async edit(userId: string, input: EditScheduledInput, now = new Date()): Promise<ScheduledItem> {
    const current = await own(userId, input.scheduledId);
    if (current.status !== "PENDING") refuseNotPending(current.status);
    if (input.sendAt) checkSendAt(input.sendAt, now);
    const updated = await prisma.scheduledMessage.updateMany({
      where: { id: input.scheduledId, authorId: userId, status: "PENDING" },
      data: {
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.sendAt ? { sendAt: input.sendAt, armedFor: null } : {}),
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
      },
    });
    // Sent or cancelled between the read and the write.
    if (!updated.count) refuseNotPending((await own(userId, input.scheduledId)).status);
    if (input.sendAt) await armScheduled(input.scheduledId, input.sendAt);
    changed(userId);
    return itemById(input.scheduledId);
  },

  // FR-42: posts at once, through the same claim as the due runner, so a
  // simultaneous due call cannot post it a second time.
  async sendNow(userId: string, input: ScheduledRefInput): Promise<ScheduledItem> {
    const current = await own(userId, input.scheduledId);
    if (current.status !== "PENDING") refuseNotPending(current.status);
    const result = await deliverScheduled(input.scheduledId, { now: new Date(), force: true, authorId: userId });
    if (result.outcome === "skipped") refuseNotPending((await own(userId, input.scheduledId)).status);
    return itemById(input.scheduledId);
  },

  // FR-42: cancels a pending message; on a failed one it dismisses it.
  async cancel(userId: string, input: ScheduledRefInput): Promise<{ cancelled: true }> {
    const current = await own(userId, input.scheduledId);
    const updated = await prisma.scheduledMessage.updateMany({
      where: { id: input.scheduledId, authorId: userId, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "CANCELLED" },
    });
    if (!updated.count) refuseNotPending(current.status === "PENDING" ? (await own(userId, input.scheduledId)).status : current.status);
    changed(userId);
    return { cancelled: true };
  },

  async count(userId: string): Promise<{ pending: number; failed: number }> {
    const groups = await prisma.scheduledMessage.groupBy({
      by: ["status"],
      where: { authorId: userId, status: { in: ["PENDING", "FAILED"] }, ...notHeldWhere(userId) },
      _count: { _all: true },
    });
    const of = (status: string) => groups.find((group) => group.status === status)?._count._all ?? 0;
    return { pending: of("PENDING"), failed: of("FAILED") };
  },
};
