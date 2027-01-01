import { randomUUID } from "node:crypto";
import type {
  ListNotificationsInput,
  MarkAllNotificationsReadInput,
  MarkNotificationReadInput,
} from "@repo/validators/notification";
import type { NotificationType, Prisma } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import {
  recordNotificationAudit,
  recordNotificationOperation,
} from "../observability/security-events";
import { enqueueNotificationFanout, type NotificationJobData } from "../queue/notification.queue";
import { discussionFollowerIds } from "./follow.service";
import { extractMentions, normalizeUsername } from "../utils/mentions";
import { toPaginatedResult, type PaginatedResult } from "../../src/common/utils/pagination";
import { applyNotificationPreferences } from "./notification.preferences";
import { planMessageDeliveries, type MessageCreatedEvent } from "./message.notifications";
import { emitLive } from "../live/publish";
import type { PageNotificationEvent } from "./page-notifications/events";
import { planPageComment } from "./page-notifications/comments";
import { planPageMentions } from "./page-notifications/mentions";
import { planPageTasks } from "./page-notifications/tasks";
import { planVerificationDue } from "./page-notifications/verification";
import type { WorkNotificationEvent } from "./work-notifications/events";
import { planTaskAssigned } from "./work-notifications/assigned";
import { planTaskDue } from "./work-notifications/due";
import { planTaskMentions } from "./work-notifications/mentions";
import { planTaskComment } from "./work-notifications/comments";
import { planDecisionDelivered } from "./work-notifications/delivered";
import { planAutomationNotify } from "./work-notifications/automation";
import type { IntelligenceNotificationEvent } from "./intelligence-notifications/events";
import { planDecisionConflict } from "./intelligence-notifications/conflict";
import { prismaTx } from "../db/prisma";
import { accessMemberWhere, fullMemberIds, fullMemberWhere } from "../enterprise/membership";
import { teamMentionRecipients } from "../teams/team-mentions";
import type { EnterpriseNotificationEvent } from "./enterprise-notifications/events";
import { planEnterpriseNotice } from "./enterprise-notifications/notice";
import { notHeldWhere } from "../two-step/context";

type RequestContext = {
  requestId: string;
};

type NotificationResource = {
  workspaceId: string;
  discussionId: string | null;
  commentId: string | null;
};

function notificationDedupeKey(params: {
  type: NotificationType;
  recipientUserId: string;
  workspaceId: string;
  discussionId: string | null;
  commentId: string | null;
}): string {
  return [
    "notification",
    params.type,
    params.recipientUserId,
    params.workspaceId,
    params.discussionId ?? "none",
    params.commentId ?? "none",
  ].join(":");
}

// Who a text mentions: by name (null), or as a member of @<team handle>.
type Mentions = Map<string, string | null>;

async function resolveMentionUserIds(
  workspaceId: string,
  actorUserId: string,
  text: string,
): Promise<Mentions> {
  const mentions = extractMentions(text);
  if (mentions.length === 0) {
    return new Map();
  }

  const mentionSet = new Set(mentions);
  const members = await prisma.workspaceMember.findMany({
    where: {
      ...fullMemberWhere(workspaceId),
      user: {
        username: {
          in: mentions,
        },
      },
    },
    select: {
      userId: true,
      user: {
        select: {
          username: true,
          avatarKey: true,
        },
      },
    },
  });

  const resolved: Mentions = new Map();
  for (const member of members) {
    if (member.userId === actorUserId) {
      continue;
    }
    const normalized = normalizeUsername(member.user.username ?? "");
    if (normalized && mentionSet.has(normalized)) {
      resolved.set(member.userId, null);
    }
  }
  // H7 slot (team mentions, FR-10): row 2 fills teamMentionRecipients's body. Every full member reads a discussion.
  for (const { userId, teamHandle } of await teamMentionRecipients(prismaTx, {
    workspaceId, text, writerId: actorUserId, alreadyMentioned: [...resolved.keys()],
    canRead: (userIds) => fullMemberIds(prismaTx, workspaceId, userIds),
  })) {
    if (!resolved.has(userId)) resolved.set(userId, teamHandle);
  }
  return resolved;
}

async function getWorkspaceRecipients(
  workspaceId: string,
  actorUserId: string,
): Promise<string[]> {
  const members = await prisma.workspaceMember.findMany({
    where: {
      ...fullMemberWhere(workspaceId),
      userId: {
        not: actorUserId,
      },
    },
    select: {
      userId: true,
    },
  });

  return members.map((m) => m.userId);
}

type Metadata = Record<string, string | number | boolean | null>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

// Real time kinds sent to named people through the "direct" event.
export type DirectNotificationType = Extract<NotificationType, "CHANNEL_ADDED" | "REMINDER_DUE" | "SCHEDULED_SEND_FAILED" | "POLL_CLOSED">;

// A notification-worthy event. The request publishes one of these; the queue
// consumer expands it into one notification per recipient, so a write never
// waits on the size of the workspace.
export type NotificationEvent =
  | {
      kind: "discussion_created";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      discussionId: string;
      title: string;
      body: string;
    }
  | {
      kind: "comment_created";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      discussionId: string;
      commentId: string;
      body: string;
      parentCommentId: string | null;
    }
  | {
      // Decision reviews (decision reviews PRD, FR-13): reviewers when asked or
      // asked again, the author when someone answers. Dissent notes (signature
      // depth FRD, FR-11, FR-40): the decision's owner.
      kind: "decision_review";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      decisionId: string;
      question: string;
      type: "REVIEW_REQUESTED" | "REVIEW_RESPONDED" | "DISSENT_ADDED";
      recipientUserIds: string[];
      message: string;
      occurredAt: string;
    }
  | {
      // Invite links PRD, FR-10: the link's creator, when someone joins with it.
      kind: "invite_accepted";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      inviteId: string;
      recipientUserId: string;
      message: string;
      occurredAt: string;
    }
  | {
      // Open questions (signature depth FRD, FR-5, FR-40): the asker, when a
      // reply or a proposal answers their question.
      kind: "question_answered";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      discussionId: string;
      commentId: string;
      recipientUserId: string;
      decisionId: string | null;
      message: string;
      occurredAt: string;
    }
  | {
      // Real time (H3 FRD, FR-65): a notification for named people, planned
      // only against current membership. CHANNEL_ADDED, REMINDER_DUE,
      // SCHEDULED_SEND_FAILED and POLL_CLOSED use it. dedupeKey is the stable
      // part of each row's key, such as "reminder:<id>:<remindAt epoch>".
      kind: "direct";
      requestId: string;
      actorUserId: string;
      workspaceId: string;
      type: DirectNotificationType;
      recipientUserIds: string[];
      message: string;
      dedupeKey: string;
      conversationId: string | null;
      messageId: string | null;
      discussionId: string | null;
      commentId: string | null;
      metadata: Metadata;
      occurredAt: string;
    }
  // A message was sent (H3 FR-23 to FR-25): planned by planMessageDeliveries.
  | MessageCreatedEvent
  // Knowledge (H4 FR-17, FR-38, FR-60, FR-69): each planned by its row's planner.
  | PageNotificationEvent
  // Work (H5 FR-10 to FR-12, FR-15, FR-23, FR-65): each planned by its row's planner.
  | WorkNotificationEvent
  // Intelligence (H6 FR-41): planned by its row's planner.
  | IntelligenceNotificationEvent
  // Enterprise (H7 FR-77): notices to named people.
  | EnterpriseNotificationEvent
  | {
      kind: "mentions_added";
      requestId: string;
      actorUserId: string;
      resource: NotificationResource;
      previousText: string;
      updatedText: string;
      updatedAt: string;
    };

function buildDeliveries(params: {
  actorUserId: string;
  recipients: string[];
  mentions: Mentions;
  resource: NotificationResource;
  genericType: NotificationType;
  genericMessage: string;
  mentionMessage: string;
  metadata: Metadata;
  dedupeSuffix?: string;
}): NotificationJobData[] {
  return params.recipients.map((recipientUserId) => {
    const isMention = params.mentions.has(recipientUserId);
    const team = params.mentions.get(recipientUserId);
    const type: NotificationType = isMention ? "MENTION" : params.genericType;
    const baseDedupeKey = notificationDedupeKey({
      type,
      recipientUserId,
      workspaceId: params.resource.workspaceId,
      discussionId: params.resource.discussionId,
      commentId: params.resource.commentId,
    });
    return {
      dedupeKey: params.dedupeSuffix ? `${baseDedupeKey}:${params.dedupeSuffix}` : baseDedupeKey,
      recipientUserId,
      actorUserId: params.actorUserId,
      workspaceId: params.resource.workspaceId,
      discussionId: params.resource.discussionId,
      commentId: params.resource.commentId,
      type,
      // "You were mentioned in a comment." or "You were mentioned in a comment (@design)." (H7 FR-10).
      message: isMention ? (team ? params.mentionMessage.replace(/\.$/, ` (@${team}).`) : params.mentionMessage) : params.genericMessage,
      metadata: params.metadata,
    };
  });
}

// Resolves recipients against current membership and each person's
// notification preferences (settings PRD, FR-4, FR-5). Runs in the queue
// consumer (and in tests); it only reads, so a retried job plans the same
// deliveries.
export async function planNotificationDeliveries(event: NotificationEvent): Promise<NotificationJobData[]> {
  return applyNotificationPreferences(await planEventDeliveries(event));
}

async function planEventDeliveries(event: NotificationEvent): Promise<NotificationJobData[]> {
  if (event.kind === "decision_review") {
    // Only people who are still members, never the person who acted.
    const members = await prisma.workspaceMember.findMany({
      where: { ...fullMemberWhere(event.workspaceId), userId: { in: event.recipientUserIds.filter((id) => id !== event.actorUserId) } },
      select: { userId: true },
    });
    return members.map(({ userId }) => ({
      dedupeKey: ["notification", event.type, userId, event.workspaceId, "decision", event.decisionId, event.occurredAt].join(":"),
      recipientUserId: userId,
      actorUserId: event.actorUserId,
      workspaceId: event.workspaceId,
      discussionId: null,
      commentId: null,
      type: event.type,
      message: event.message,
      metadata: { decisionId: event.decisionId, question: event.question },
    }));
  }
  if (event.kind === "invite_accepted") {
    // Only if the creator is still a member, and never for joining your own link.
    if (event.recipientUserId === event.actorUserId) return [];
    const member = await prisma.workspaceMember.findFirst({
      where: fullMemberWhere(event.workspaceId, event.recipientUserId),
      select: { userId: true },
    });
    if (!member) return [];
    return [{
      dedupeKey: ["notification", "INVITE_ACCEPTED", event.recipientUserId, event.workspaceId, "invite", event.inviteId, event.actorUserId].join(":"),
      recipientUserId: event.recipientUserId,
      actorUserId: event.actorUserId,
      workspaceId: event.workspaceId,
      discussionId: null,
      commentId: null,
      type: "INVITE_ACCEPTED",
      message: event.message,
      metadata: { inviteId: event.inviteId },
    }];
  }
  if (event.kind === "question_answered") {
    // Only if the asker is still a member, and never for answering your own.
    if (event.recipientUserId === event.actorUserId) return [];
    const member = await prisma.workspaceMember.findFirst({
      where: fullMemberWhere(event.workspaceId, event.recipientUserId),
      select: { userId: true },
    });
    if (!member) return [];
    return [{
      dedupeKey: ["notification", "QUESTION_ANSWERED", event.recipientUserId, event.workspaceId, "question", event.commentId, event.occurredAt].join(":"),
      recipientUserId: event.recipientUserId,
      actorUserId: event.actorUserId,
      workspaceId: event.workspaceId,
      discussionId: event.discussionId,
      commentId: event.commentId,
      type: "QUESTION_ANSWERED",
      message: event.message,
      metadata: { discussionId: event.discussionId, commentId: event.commentId, decisionId: event.decisionId },
    }];
  }
  if (event.kind === "direct") {
    // Only people who are still members of the workspace.
    const members = await prisma.workspaceMember.findMany({
      where: { ...fullMemberWhere(event.workspaceId), userId: { in: [...new Set(event.recipientUserIds)] } },
      select: { userId: true },
    });
    return members.map(({ userId }) => ({
      dedupeKey: ["notification", event.type, userId, event.workspaceId, event.dedupeKey].join(":"),
      recipientUserId: userId,
      actorUserId: event.actorUserId,
      workspaceId: event.workspaceId,
      discussionId: event.discussionId,
      commentId: event.commentId,
      conversationId: event.conversationId,
      messageId: event.messageId,
      type: event.type,
      message: event.message,
      metadata: event.metadata,
    }));
  }
  if (event.kind === "message_created") return planMessageDeliveries(event);
  // H4 slots (page planners): knowledge rows fill their own planner in server/services/page-notifications/.
  if (event.kind === "page_mentions") return planPageMentions(event);
  if (event.kind === "page_comment") return planPageComment(event);
  if (event.kind === "page_verification_due") return planVerificationDue(event);
  if (event.kind === "page_tasks_assigned") return planPageTasks(event);
  // /H4 slots
  // H5 slots (work planners): work rows fill their own planner in server/services/work-notifications/.
  if (event.kind === "task_assigned") return planTaskAssigned(event);
  if (event.kind === "task_due") return planTaskDue(event);
  if (event.kind === "task_mentions") return planTaskMentions(event);
  if (event.kind === "task_comment") return planTaskComment(event);
  if (event.kind === "decision_delivered") return planDecisionDelivered(event);
  if (event.kind === "automation_notify") return planAutomationNotify(event);
  // /H5 slots
  // H6 slots (intelligence planners): intelligence rows fill their own planner in server/services/intelligence-notifications/.
  if (event.kind === "decision_conflict") return planDecisionConflict(event);
  // /H6 slots
  // Enterprise notices (H7 FR-77): rows 2, 4, 7, 8 and 11 send them with enqueueEnterpriseNotice.
  if (event.kind === "enterprise_notice") return planEnterpriseNotice(event);
  if (event.kind === "mentions_added") {
    const [previous, updated] = await Promise.all([
      resolveMentionUserIds(event.resource.workspaceId, event.actorUserId, event.previousText),
      resolveMentionUserIds(event.resource.workspaceId, event.actorUserId, event.updatedText),
    ]);
    const added = [...updated.keys()].filter((userId) => !previous.has(userId));
    if (added.length === 0) return [];

    const message = event.resource.commentId
      ? "You were mentioned in a comment."
      : "You were mentioned in a discussion.";
    return buildDeliveries({
      actorUserId: event.actorUserId,
      recipients: added,
      mentions: updated,
      resource: event.resource,
      genericType: "MENTION",
      genericMessage: message,
      mentionMessage: message,
      metadata: {
        discussionId: event.resource.discussionId,
        commentId: event.resource.commentId,
      },
      dedupeSuffix: `edit:${event.updatedAt}`,
    });
  }

  const recipients = await getWorkspaceRecipients(event.workspaceId, event.actorUserId);
  if (recipients.length === 0) return [];

  if (event.kind === "discussion_created") {
    const mentions = await resolveMentionUserIds(event.workspaceId, event.actorUserId, `${event.title} ${event.body}`);
    return buildDeliveries({
      actorUserId: event.actorUserId,
      recipients,
      mentions,
      resource: { workspaceId: event.workspaceId, discussionId: event.discussionId, commentId: null },
      genericType: "DISCUSSION_CREATED",
      genericMessage: "New discussion created in your workspace.",
      mentionMessage: "You were mentioned in a discussion.",
      metadata: { discussionId: event.discussionId },
    });
  }

  // Replies go to the discussion's followers and to anyone mentioned; members
  // who muted the discussion hear only when mentioned (FR-10, FR-11).
  const [mentions, followers] = await Promise.all([
    resolveMentionUserIds(event.workspaceId, event.actorUserId, event.body),
    discussionFollowerIds(event.workspaceId, event.discussionId),
  ]);
  return buildDeliveries({
    actorUserId: event.actorUserId,
    recipients: recipients.filter((userId) => followers.has(userId) || mentions.has(userId)),
    mentions,
    resource: { workspaceId: event.workspaceId, discussionId: event.discussionId, commentId: event.commentId },
    genericType: "COMMENT_CREATED",
    genericMessage: "New comment added in a discussion.",
    mentionMessage: "You were mentioned in a comment.",
    metadata: {
      discussionId: event.discussionId,
      commentId: event.commentId,
      parentCommentId: event.parentCommentId,
    },
  });
}

// Publishing is best effort: the user's write already succeeded, so a failed
// publish is logged instead of failing the request.
async function publishEvent(event: NotificationEvent, resource: NotificationResource): Promise<void> {
  const timestamp = new Date().toISOString();
  try {
    await enqueueNotificationFanout(event);
    await recordNotificationOperation({
      requestId: event.requestId,
      actorUserId: event.actorUserId,
      recipientUserId: null,
      workspaceId: resource.workspaceId,
      notificationId: null,
      action: "enqueue",
      timestamp,
    });
  } catch (error) {
    await recordNotificationOperation({
      requestId: event.requestId,
      actorUserId: event.actorUserId,
      recipientUserId: null,
      workspaceId: resource.workspaceId,
      notificationId: null,
      action: "enqueue_failed",
      timestamp,
    });
    console.error(
      JSON.stringify({
        level: "ERROR",
        event: "notification.enqueue.failed",
        requestId: event.requestId,
        actorUserId: event.actorUserId,
        kind: event.kind,
        workspaceId: resource.workspaceId,
        discussionId: resource.discussionId,
        commentId: resource.commentId,
        error: String(error),
        timestamp,
      }),
    );
  }
}

export const notificationService = {
  async enqueueDecisionReview(params: Omit<Extract<NotificationEvent, { kind: "decision_review" }>, "kind" | "occurredAt" | "requestId"> & { requestId?: string }): Promise<void> {
    if (!params.recipientUserIds.length) return;
    await publishEvent(
      { kind: "decision_review", ...params, requestId: params.requestId ?? randomUUID(), occurredAt: new Date().toISOString() },
      { workspaceId: params.workspaceId, discussionId: null, commentId: null },
    );
  },

  async enqueueInviteAccepted(params: Omit<Extract<NotificationEvent, { kind: "invite_accepted" }>, "kind" | "occurredAt">): Promise<void> {
    await publishEvent(
      { kind: "invite_accepted", ...params, occurredAt: new Date().toISOString() },
      { workspaceId: params.workspaceId, discussionId: null, commentId: null },
    );
  },

  async enqueueQuestionAnswered(params: Omit<Extract<NotificationEvent, { kind: "question_answered" }>, "kind" | "occurredAt" | "requestId"> & { requestId?: string }): Promise<void> {
    await publishEvent(
      { kind: "question_answered", ...params, requestId: params.requestId ?? randomUUID(), occurredAt: new Date().toISOString() },
      { workspaceId: params.workspaceId, discussionId: params.discussionId, commentId: params.commentId },
    );
  },

  // Real time (H3): CHANNEL_ADDED, REMINDER_DUE, SCHEDULED_SEND_FAILED, POLL_CLOSED.
  async enqueueDirect(params: Omit<Extract<NotificationEvent, { kind: "direct" }>, "kind" | "occurredAt" | "requestId" | "conversationId" | "messageId" | "discussionId" | "commentId" | "metadata"> & {
    requestId?: string;
    conversationId?: string | null;
    messageId?: string | null;
    discussionId?: string | null;
    commentId?: string | null;
    metadata?: Metadata;
  }): Promise<void> {
    if (!params.recipientUserIds.length) return;
    await publishEvent(
      {
        kind: "direct", ...params, requestId: params.requestId ?? randomUUID(), occurredAt: new Date().toISOString(),
        conversationId: params.conversationId ?? null, messageId: params.messageId ?? null,
        discussionId: params.discussionId ?? null, commentId: params.commentId ?? null, metadata: params.metadata ?? {},
      },
      { workspaceId: params.workspaceId, discussionId: params.discussionId ?? null, commentId: params.commentId ?? null },
    );
  },

  // Real time (H3): after a message commits; the consumer plans who hears.
  async enqueueMessageCreated(params: Omit<MessageCreatedEvent, "kind" | "occurredAt" | "requestId"> & { requestId?: string }): Promise<void> {
    await publishEvent(
      { kind: "message_created", ...params, requestId: params.requestId ?? randomUUID(), occurredAt: new Date().toISOString() },
      { workspaceId: params.workspaceId, discussionId: null, commentId: null },
    );
  },

  // Knowledge (H4): page mentions, comments, assigned tasks and verification due.
  async enqueuePageEvent(event: DistributiveOmit<PageNotificationEvent, "requestId" | "occurredAt"> & { requestId?: string }): Promise<void> {
    await publishEvent(
      { ...event, requestId: event.requestId ?? randomUUID(), occurredAt: new Date().toISOString() } as PageNotificationEvent,
      { workspaceId: event.workspaceId, discussionId: null, commentId: null },
    );
  },

  // Work (H5): assignments, due dates, mentions, comments, delivered
  // decisions and rule notifications.
  async enqueueWorkEvent(event: DistributiveOmit<WorkNotificationEvent, "requestId" | "occurredAt"> & { requestId?: string }): Promise<void> {
    await publishEvent(
      { ...event, requestId: event.requestId ?? randomUUID(), occurredAt: new Date().toISOString() } as WorkNotificationEvent,
      { workspaceId: event.workspaceId, discussionId: null, commentId: null },
    );
  },

  // Intelligence (H6): a possible contradiction that stands (FR-41).
  async enqueueIntelligenceEvent(event: DistributiveOmit<IntelligenceNotificationEvent, "requestId" | "occurredAt"> & { requestId?: string }): Promise<void> {
    await publishEvent(
      { ...event, requestId: event.requestId ?? randomUUID(), occurredAt: new Date().toISOString() } as IntelligenceNotificationEvent,
      { workspaceId: event.workspaceId, discussionId: null, commentId: null },
    );
  },

  // Enterprise (H7 FR-77): TEAM_ADDED, GUEST_EXPIRING, WEBHOOK_DISABLED,
  // EXPORT_READY and IMPORT_FINISHED, to named full members.
  async enqueueEnterpriseNotice(event: Omit<EnterpriseNotificationEvent, "kind" | "requestId" | "occurredAt"> & { requestId?: string }): Promise<void> {
    if (!event.recipientUserIds.length) return;
    await publishEvent(
      { ...event, kind: "enterprise_notice", requestId: event.requestId ?? randomUUID(), occurredAt: new Date().toISOString() },
      { workspaceId: event.workspaceId, discussionId: null, commentId: null },
    );
  },

  async enqueueNewMentionsFromEdit(params: {
    requestId: string;
    actorUserId: string;
    resource: NotificationResource;
    previousText: string;
    updatedText: string;
    updatedAt: Date;
  }): Promise<void> {
    if (params.previousText === params.updatedText) return;
    await publishEvent(
      {
        kind: "mentions_added",
        requestId: params.requestId,
        actorUserId: params.actorUserId,
        resource: params.resource,
        previousText: params.previousText,
        updatedText: params.updatedText,
        updatedAt: params.updatedAt.toISOString(),
      },
      params.resource,
    );
  },

  async enqueueDiscussionCreated(params: {
    requestId: string;
    actorUserId: string;
    workspaceId: string;
    discussionId: string;
    title: string;
    body: string;
  }): Promise<void> {
    await publishEvent(
      { kind: "discussion_created", ...params },
      { workspaceId: params.workspaceId, discussionId: params.discussionId, commentId: null },
    );
  },

  async enqueueCommentCreated(params: {
    requestId: string;
    actorUserId: string;
    workspaceId: string;
    discussionId: string;
    commentId: string;
    body: string;
    parentCommentId: string | null;
  }): Promise<void> {
    await publishEvent(
      { kind: "comment_created", ...params },
      { workspaceId: params.workspaceId, discussionId: params.discussionId, commentId: params.commentId },
    );
  },

  async listForUser(
    userId: string,
    input: ListNotificationsInput,
    context: RequestContext,
  ): Promise<
    PaginatedResult<{
      id: string;
      type: NotificationType;
      message: string;
      workspaceId: string;
      discussionId: string | null;
      commentId: string | null;
      conversationId: string | null;
      messageId: string | null;
      pageId: string | null;
      taskId: string | null;
      metadata: Prisma.JsonValue | null;
      readAt: Date | null;
      createdAt: Date;
      actor: { id: string; name: string | null; username: string | null; avatarKey?: string | null } | null;
    }>
  > {
    const rows = await prisma.notification.findMany({
      where: {
        recipientUserId: userId,
        // membership: guest-aware (their own notifications)
        workspace: {
          members: {
            some: accessMemberWhere(userId),
          },
        },
        ...(input.unreadOnly ? { readAt: null } : {}),
      },
      take: input.take + 1,
      skip: input.cursor ? 1 : 0,
      cursor: input.cursor ? { id: input.cursor } : undefined,
      orderBy: { id: "desc" },
      select: {
        id: true,
        type: true,
        message: true,
        workspaceId: true,
        discussionId: true,
        commentId: true,
        conversationId: true,
        messageId: true,
        pageId: true,
        taskId: true,
        metadata: true,
        readAt: true,
        createdAt: true,
        actor: {
          select: {
            id: true,
            name: true,
            username: true,
            avatarKey: true,
          },
        },
      },
    });

    const paginated = toPaginatedResult(rows, input.take);
    await recordNotificationOperation({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: null,
      notificationId: null,
      action: "list",
      timestamp: new Date().toISOString(),
    });
    await recordNotificationAudit({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: null,
      discussionId: null,
      commentId: null,
      type: null,
      action: "list",
      timestamp: new Date().toISOString(),
    });
    return paginated;
  },

  async markAsRead(
    userId: string,
    input: MarkNotificationReadInput,
    context: RequestContext,
  ): Promise<{ success: true }> {
    const now = new Date();
    const updated = await prisma.notification.updateMany({
      where: {
        id: input.notificationId,
        recipientUserId: userId,
        ...notHeldWhere(userId),
      },
      data: {
        readAt: now,
      },
    });

    if (updated.count === 0) {
      throw new AppError("NOT_FOUND", "Notification not found.");
    }

    await recordNotificationOperation({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: null,
      notificationId: input.notificationId,
      action: "mark_read",
      timestamp: new Date().toISOString(),
    });
    await recordNotificationAudit({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: null,
      discussionId: null,
      commentId: null,
      type: null,
      action: "mark_read",
      timestamp: new Date().toISOString(),
    });

    emitLive({ k: "notification.read", u: userId, by: userId });
    return { success: true as const };
  },

  async markAllAsRead(
    userId: string,
    input: MarkAllNotificationsReadInput,
    context: RequestContext,
  ): Promise<{ updatedCount: number }> {
    const now = new Date();
    const updated = await prisma.notification.updateMany({
      where: {
        recipientUserId: userId,
        readAt: null,
        // What waits for their two-step sign-in stays unread (H7 FR-84).
        ...notHeldWhere(userId),
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      },
      data: {
        readAt: now,
      },
    });

    await recordNotificationOperation({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: input.workspaceId ?? null,
      notificationId: null,
      action: "mark_all_read",
      timestamp: new Date().toISOString(),
    });
    await recordNotificationAudit({
      requestId: context.requestId,
      actorUserId: userId,
      recipientUserId: userId,
      workspaceId: input.workspaceId ?? null,
      discussionId: null,
      commentId: null,
      type: null,
      action: "mark_all_read",
      timestamp: new Date().toISOString(),
    });

    emitLive({ k: "notification.read", u: userId, by: userId });
    return { updatedCount: updated.count };
  },
};
