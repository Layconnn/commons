import type { NotificationType } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { emitLive } from "../live/publish";
import type { NotificationJobData } from "../queue/notification.queue";
import { applyNotificationPreferences } from "./notification.preferences";
import { fullMemberWhere } from "../enterprise/membership";

// Revisit and outcome review reminders (signature depth TDD, Background work;
// FRD FR-23, FR-27, NFR-6). The hourly scheduler calls
// /api/decisions/reminders before the digest. A date is due when it is today
// or earlier in the owner's time zone (the digest's setting, UTC if unset).
// Each decision and date gets exactly one notification: the dedupe key is
// unique, so a second run, or two at once, writes nothing new. Reminders are
// in-app only (FR-40); the digest lists them from the due dates themselves.

const PAGE = 200;
const DAY_MS = 86_400_000;

// The calendar day it is now in a time zone, at 00:00 UTC (how chosen days
// are stored). An unknown zone reads as UTC.
export function zoneDay(now: Date, timeZone: string | null | undefined): Date {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now).map((part) => [part.type, part.value]));
    return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00.000Z`);
  } catch {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

export const dayKey = (day: Date) => day.toISOString().slice(0, 10);

// One reminder per decision and date (TDD, Data model).
export const reminderKey = (kind: "revisit" | "outcome", decisionId: string, due: Date) => `${kind}:${decisionId}:${dayKey(due)}`;
export const reminderPrefix = (kind: "revisit" | "outcome", decisionId: string) => `${kind}:${decisionId}:`;

export type ReminderRunResult = {
  // Decisions found due, and notifications newly written.
  revisitsDue: number;
  outcomeReviewsDue: number;
  created: number;
};

type Candidate = {
  id: string;
  workspaceId: string;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  ownerId: string | null;
  revisitAt: Date | null;
  outcomeReviewAt: Date | null;
  owner: { preference: { timeZone: string } | null } | null;
};

// The reminders a decision owes now, before membership and preferences.
export function remindersFor(decision: Candidate, now: Date): NotificationJobData[] {
  if (!decision.ownerId || decision.status === "SUPERSEDED") return [];
  const today = zoneDay(now, decision.owner?.preference?.timeZone);
  const reminders: NotificationJobData[] = [];
  const base = {
    recipientUserId: decision.ownerId,
    actorUserId: null,
    workspaceId: decision.workspaceId,
    discussionId: null,
    commentId: null,
  };
  if (decision.revisitAt && decision.revisitAt.getTime() <= today.getTime()) {
    reminders.push({
      ...base,
      dedupeKey: reminderKey("revisit", decision.id, decision.revisitAt),
      type: "REVISIT_DUE" satisfies NotificationType,
      message: `Time to revisit: ${decision.question}`,
      metadata: { decisionId: decision.id, question: decision.question, dueAt: dayKey(decision.revisitAt) },
    });
  }
  if (decision.status === "DECIDED" && decision.outcomeReviewAt && decision.outcomeReviewAt.getTime() <= today.getTime()) {
    reminders.push({
      ...base,
      dedupeKey: reminderKey("outcome", decision.id, decision.outcomeReviewAt),
      type: "OUTCOME_REVIEW_DUE" satisfies NotificationType,
      message: `How did it go: ${decision.question}`,
      metadata: { decisionId: decision.id, question: decision.question, dueAt: dayKey(decision.outcomeReviewAt) },
    });
  }
  return reminders;
}

export async function runDecisionReminders(options: { now?: Date; onlyWorkspaceIds?: string[] } = {}): Promise<ReminderRunResult> {
  const now = options.now ?? new Date();
  // No zone is more than a day ahead of UTC, so nothing due anywhere is later
  // than tomorrow in UTC; each owner's own day is checked below.
  const horizon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY_MS);
  const result: ReminderRunResult = { revisitsDue: 0, outcomeReviewsDue: 0, created: 0 };
  let cursor: string | undefined;
  for (;;) {
    const page: Candidate[] = await prisma.decision.findMany({
      where: {
        deletedAt: null,
        ownerId: { not: null },
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(options.onlyWorkspaceIds ? { workspaceId: { in: options.onlyWorkspaceIds } } : {}),
        OR: [
          { status: { in: ["PROPOSED", "DECIDED"] }, revisitAt: { lte: horizon } },
          { status: "DECIDED", outcomeReviewAt: { lte: horizon } },
        ],
      },
      orderBy: { id: "asc" },
      take: PAGE,
      select: {
        id: true, workspaceId: true, question: true, status: true, ownerId: true, revisitAt: true, outcomeReviewAt: true,
        owner: { select: { preference: { select: { timeZone: true } } } },
      },
    });
    if (!page.length) return result;
    cursor = page[page.length - 1]!.id;

    const planned = page.flatMap((decision) => remindersFor(decision, now));
    result.revisitsDue += planned.filter((item) => item.type === "REVISIT_DUE").length;
    result.outcomeReviewsDue += planned.filter((item) => item.type === "OUTCOME_REVIEW_DUE").length;
    if (planned.length) {
      // Only owners who are still members (the owner is cleared on removal;
      // this also covers a removal racing the run), then their levels.
      const members = await prisma.workspaceMember.findMany({
        where: { ...fullMemberWhere(), OR: planned.map((item) => ({ workspaceId: item.workspaceId, userId: item.recipientUserId })) },
        select: { workspaceId: true, userId: true },
      });
      const isMember = new Set(members.map((member) => `${member.workspaceId}:${member.userId}`));
      const deliveries = await applyNotificationPreferences(planned.filter((item) => isMember.has(`${item.workspaceId}:${item.recipientUserId}`)));
      if (deliveries.length) {
        const { count } = await prisma.notification.createMany({
          data: deliveries.map((delivery) => ({
            dedupeKey: delivery.dedupeKey,
            recipientUserId: delivery.recipientUserId,
            actorUserId: null,
            workspaceId: delivery.workspaceId,
            discussionId: null,
            commentId: null,
            type: delivery.type,
            message: delivery.message,
            metadata: delivery.metadata ?? undefined,
          })),
          skipDuplicates: true,
        });
        result.created += count;
        // Inbox and Needs you update live. A repeat run writes nothing and
        // stays quiet; when some rows are new, a refresh for an owner whose
        // reminder already existed is harmless.
        if (count) {
          for (const recipient of new Set(deliveries.map((delivery) => delivery.recipientUserId))) emitLive({ k: "notification.created", u: recipient });
        }
      }
    }
    if (page.length < PAGE) return result;
  }
}
