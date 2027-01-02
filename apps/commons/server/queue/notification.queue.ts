import { createHash } from "node:crypto";
import type { Queue } from "bullmq";
import type { NotificationType } from "../../app/generated/prisma/client";
import type { NotificationEvent } from "../services/notification.service";

import { env } from "../env";
import { notificationBacklog } from "./notification.backlog";

export const NOTIFICATION_QUEUE_NAME = "notification-delivery";

export type NotificationJobData = {
  dedupeKey: string;
  recipientUserId: string;
  actorUserId: string | null;
  workspaceId: string;
  discussionId: string | null;
  commentId: string | null;
  type: NotificationType;
  message: string;
  metadata: Record<string, string | number | boolean | null> | null;
  // Real time (H3): message notifications point at their conversation and
  // message, so reading the conversation marks them read (FR-65).
  conversationId?: string | null;
  messageId?: string | null;
  // Knowledge (H4 FR-71): page notifications open their page.
  pageId?: string | null;
  // Work (H5 FR-77): task notifications open their task.
  taskId?: string | null;
};

type NotificationQueueDriver = "vercel" | "bullmq";

// On Vercel, jobs go to Vercel Queues and the consumer route in
// app/api/queues/notifications delivers them; Vercel cannot host a long-lived
// BullMQ worker. Everywhere else (local development, a Railway or Docker worker)
// jobs go to BullMQ. NOTIFICATION_QUEUE_DRIVER overrides the choice.
export function resolveNotificationQueueDriver(): NotificationQueueDriver {
  if (env.NOTIFICATION_QUEUE_DRIVER) {
    return env.NOTIFICATION_QUEUE_DRIVER;
  }
  return process.env.VERCEL ? "vercel" : "bullmq";
}

export type NotificationJobName = "deliver" | "fanout";
export type NotificationQueuePayload = NotificationJobData | NotificationEvent;

// What a Vercel Queue message carries; BullMQ keeps the name and id on the job.
// jobId is absent on messages published before backlog tracking existed.
export type NotificationQueueMessage = { name: NotificationJobName; payload: NotificationQueuePayload; jobId?: string };

let bullQueue: Queue<NotificationQueuePayload> | null = null;

// Created on first use so builds and Vercel functions never open a BullMQ connection.
async function getBullQueue(): Promise<Queue<NotificationQueuePayload>> {
  if (!bullQueue) {
    const { createQueue } = await import("./bullmq");
    bullQueue = createQueue<NotificationQueuePayload>(NOTIFICATION_QUEUE_NAME);
  }
  return bullQueue;
}

export const notificationQueue = {
  async add(name: NotificationJobName, payload: NotificationQueuePayload, options: { jobId: string }): Promise<void> {
    if (resolveNotificationQueueDriver() === "vercel") {
      const { send } = await import("@vercel/queue");
      // The same job id makes a repeated enqueue deliver only once.
      const message: NotificationQueueMessage = { name, payload, jobId: options.jobId };
      await send(NOTIFICATION_QUEUE_NAME, message, { idempotencyKey: options.jobId });
      await notificationBacklog.markPublished(options.jobId);
      return;
    }

    const queue = await getBullQueue();
    await queue.add(name, payload, options);
    await notificationBacklog.markPublished(options.jobId);
  },

  async close(): Promise<void> {
    if (bullQueue) {
      await bullQueue.close();
      bullQueue = null;
    }
  },
};

export async function enqueueNotificationJob(payload: NotificationJobData): Promise<void> {
  await notificationQueue.add("deliver", payload, {
    jobId: createHash("sha256").update(payload.dedupeKey).digest("hex"),
  });
}

function fanoutJobId(event: NotificationEvent): string {
  const parts =
    event.kind === "mentions_added"
      ? [event.kind, event.resource.workspaceId, event.resource.discussionId, event.resource.commentId, event.updatedAt]
      : event.kind === "comment_created"
        ? [event.kind, event.workspaceId, event.commentId]
        : event.kind === "decision_review"
          ? [event.kind, event.workspaceId, event.decisionId, event.type, event.occurredAt]
          : event.kind === "invite_accepted"
            ? [event.kind, event.workspaceId, event.inviteId, event.actorUserId]
          : event.kind === "question_answered"
            ? [event.kind, event.workspaceId, event.commentId, event.occurredAt]
          : event.kind === "direct"
            ? [event.kind, event.workspaceId, event.type, event.dedupeKey]
          : event.kind === "message_created"
            // An edit that adds mentions is a new job (H3 FR-18).
            ? [event.kind, event.workspaceId, event.messageId, event.editedAt ?? ""]
          // Page events (H4): one job per planned change.
          : event.kind === "page_mentions"
            ? [event.kind, event.pageId, ...event.mentions.map((mention) => `${mention.blockId}/${mention.userId}`), ...(event.teamMentions ?? []).map((mention) => `${mention.blockId}/@${mention.handle}`)]
          : event.kind === "page_comment"
            ? [event.kind, event.pageId, event.commentId]
          : event.kind === "page_tasks_assigned"
            ? [event.kind, event.pageId, ...event.tasks.map((task) => `${task.taskId}/${task.assigneeId}`)]
          : event.kind === "page_verification_due"
            ? [event.kind, event.pageId, event.day]
          // Work events (H5): one job per planned change.
          : event.kind === "task_assigned"
            ? [event.kind, event.taskId, event.assigneeId, event.occurredAt]
          : event.kind === "task_due"
            ? [event.kind, event.taskId, event.day]
          : event.kind === "task_mentions"
            ? [event.kind, event.taskId, event.source.kind, event.source.id, ...event.userIds]
          : event.kind === "task_comment"
            ? [event.kind, event.taskId, event.commentId]
          : event.kind === "decision_delivered"
            ? [event.kind, event.decisionId, event.deliveredAt]
          : event.kind === "automation_notify"
            ? [event.kind, event.runId, ...event.recipientUserIds]
          // Intelligence events (H6): once per pair of decisions.
          : event.kind === "decision_conflict"
            ? [event.kind, event.decisionId, event.candidateId]
          // Enterprise notices (H7): the sender's key makes it one notice.
          : event.kind === "enterprise_notice"
            ? [event.kind, event.workspaceId, event.type, event.dedupeKey]
          : [event.kind, event.workspaceId, event.discussionId];
  return createHash("sha256").update(parts.join(":")).digest("hex");
}

// One job per event; the consumer expands it into per-recipient notifications.
export async function enqueueNotificationFanout(event: NotificationEvent): Promise<void> {
  await notificationQueue.add("fanout", event, { jobId: fanoutJobId(event) });
}
