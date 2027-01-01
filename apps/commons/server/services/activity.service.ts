import type { ActivityFilter, ListActivityInput } from "@repo/validators/activity";
import type { ActivityKind, ActivitySubjectType, Prisma } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { currentVia } from "../enterprise/actor-context";
import { fullMemberWhere } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { noticesFromActivity } from "../live/fromActivity";
import { emitLive } from "../live/publish";
import { enqueueWebhookEvents } from "../webhooks/outbox";

// Any client that can write inside the caller's transaction (the webhook
// outbox writes in it too, H7 NFR-13).
type ActivityWriter = Pick<Prisma.TransactionClient, "activityEvent" | "user" | "webhookEndpoint" | "webhookEvent" | "webhookDelivery" | "workspace" | "workspaceMember">;

export type ActivitySummary = Record<string, string | number | boolean | null>;

export type RecordActivityInput = {
  workspaceId: string;
  // Null for changes by a rule, GitHub or Commons itself (work FRD, FR-70),
  // which then pass actorLabel.
  actorUserId: string | null;
  // Pass when the caller already has it; otherwise it is read in the same transaction.
  actorLabel?: string;
  kind: ActivityKind;
  subjectType: ActivitySubjectType;
  subjectId: string;
  summary?: ActivitySummary;
};

// Summaries are snapshots for feeds, never full bodies: long text is cut short.
const SUMMARY_TEXT_LIMIT = 200;

function trimSummary(summary: ActivitySummary | undefined): ActivitySummary | undefined {
  if (!summary) return undefined;
  return Object.fromEntries(
    Object.entries(summary).map(([key, value]) => [
      key,
      typeof value === "string" && value.length > SUMMARY_TEXT_LIMIT ? `${value.slice(0, SUMMARY_TEXT_LIMIT - 1)}…` : value,
    ]),
  );
}

export function activityActorLabel(user: { name: string | null; username: string }): string {
  return user.name?.trim() || user.username;
}

// Writes one event. Call it with the transaction client of the change it
// describes, so the change and its event commit or roll back together.
export async function recordActivity(db: ActivityWriter, input: RecordActivityInput): Promise<void> {
  let actorLabel = input.actorLabel;
  if (!actorLabel) {
    const actor = input.actorUserId ? await db.user.findUnique({ where: { id: input.actorUserId }, select: { name: true, username: true } }) : null;
    actorLabel = actor ? activityActorLabel(actor) : input.actorUserId ? "Unknown member" : "Commons";
  }
  // How the action was made (H7 FR-3): the API, SCIM, an import, a rule or a sweep set it.
  const via = currentVia();
  const created = await db.activityEvent.create({
    data: {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      actorLabel,
      kind: input.kind,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      summary: trimSummary(input.summary),
      via: via.via,
      viaRef: via.viaRef,
      viaLabel: via.viaLabel,
    },
    select: { id: true, createdAt: true, summary: true },
  });
  // The webhook outbox (H7 NFR-13): the event's deliveries commit with it.
  await enqueueWebhookEvents(db, {
    id: created.id, workspaceId: input.workspaceId, actorUserId: input.actorUserId, actorLabel, kind: input.kind,
    subjectType: input.subjectType, subjectId: input.subjectId, summary: created.summary, via: via.via, viaLabel: via.viaLabel, createdAt: created.createdAt,
  });
  // Published only after the request succeeds (server/live/publish.ts).
  for (const notice of noticesFromActivity(input)) emitLive(notice);
}

// The display name of a member an event is about, read inside the transaction.
export async function memberLabel(db: Pick<Prisma.TransactionClient, "user">, userId: string): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  return user ? activityActorLabel(user) : "Unknown member";
}

// ---------------------------------------------------------------------------
// Reading the log
// ---------------------------------------------------------------------------

const KINDS_BY_FILTER: Record<Exclude<ActivityFilter, "all">, ActivityKind[]> = {
  discussions: ["DISCUSSION_CREATED", "DISCUSSION_UPDATED", "DISCUSSION_DELETED"],
  comments: [
    "COMMENT_CREATED", "COMMENT_UPDATED", "COMMENT_DELETED", "COMMENT_PINNED", "COMMENT_UNPINNED",
    // Questions are comments (signature depth FRD, FR-39).
    "QUESTION_ASKED", "QUESTION_ANSWERED", "QUESTION_REOPENED",
  ],
  decisions: [
    "DECISION_PROPOSED", "DECISION_EDITED", "DECISION_FINALIZED", "DECISION_SUPERSEDED", "DECISION_DELETED",
    "DECISION_REVIEW_REQUESTED", "DECISION_REVIEW_RESPONDED", "DECISION_REVIEW_WITHDRAWN", "DECISION_REVIEWS_RESET", "DECISION_REVIEW_RULE_CHANGED",
    // Signature depth (H2 FRD, FR-39).
    "DECISION_PROMOTED_FROM_COMMENT", "DECISION_DETAILS_CHANGED",
    "DECISION_DISSENT_RECORDED", "DECISION_DISSENT_EDITED", "DECISION_DISSENT_WITHDRAWN",
    "DECISION_LINKED", "DECISION_UNLINKED", "DECISION_REVISITED", "DECISION_OUTCOME_REVIEWED",
    // Real time (H3 FRD, FR-64).
    "DECISION_PROMOTED_FROM_MESSAGE", "POLL_CONVERTED",
    // Knowledge (H4 FRD, FR-70).
    "DECISION_PROPOSED_FROM_PAGE",
    // Work (H5 FRD, FR-76).
    "DECISION_DELIVERED",
    // Public Premises.
    "DECISION_REOPENED", "DECISION_KEPT",
  ],
  // Public channels and polls outside private conversations (H3 FR-64).
  channels: ["CHANNEL_CREATED", "CHANNEL_UPDATED", "CHANNEL_ARCHIVED", "CHANNEL_UNARCHIVED", "POLL_CREATED", "POLL_CLOSED", "POLL_CONVERTED"],
  // Pages and databases outside Private (H4 FR-70).
  pages: ["PAGE_CREATED", "PAGE_ARCHIVED", "PAGE_RESTORED", "PAGE_VERIFIED", "PAGE_VERSION_NAMED", "DATABASE_CREATED", "DECISION_PROPOSED_FROM_PAGE", "IMPORT_COMPLETED", "IMPORT_UNDONE"],
  // Tasks, projects, cycles, GitHub and rules (H5 FR-76).
  work: [
    "TASK_CREATED", "TASK_COMPLETED", "TASK_DELETED", "PROJECT_CREATED", "PROJECT_UPDATED", "CYCLE_STARTED", "CYCLE_COMPLETED",
    "DECISION_DELIVERED", "GITHUB_CONNECTED", "GITHUB_DISCONNECTED", "AUTOMATION_CREATED", "AUTOMATION_DISABLED",
  ],
  // The AI switch is a workspace setting (H6 FR-49).
  // Teams (H7 FR-78) are about members.
  members: [
    "WORKSPACE_CREATED", "WORKSPACE_UPDATED", "MEMBER_ADDED", "MEMBER_ROLE_CHANGED", "MEMBER_REMOVED", "OWNERSHIP_TRANSFERRED", "AI_ENABLED", "AI_DISABLED",
    "TEAM_CREATED", "TEAM_UPDATED", "TEAM_ARCHIVED", "TEAM_RESTORED", "TEAM_MEMBERS_CHANGED",
  ],
};

export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  createdAt: Date;
  actor: { id: string | null; label: string };
  subjectType: ActivitySubjectType;
  subjectId: string;
  // False when the subject was deleted or the member has left; the item stays, without a link.
  available: boolean;
  // The discussion a discussion or comment event belongs to, when it still exists.
  discussion: { id: string; title: string } | null;
  summary: ActivitySummary | null;
  // How it was made (H7 FR-3); null for the app and for rows written before H7.
  via: { kind: "API" | "SCIM" | "IMPORT" | "AUTOMATION" | "SYSTEM"; label: string | null } | null;
};

// The stored columns of an event, as listed.
export const activityRowSelect = {
  id: true, kind: true, createdAt: true, actorUserId: true, actorLabel: true,
  subjectType: true, subjectId: true, summary: true, via: true, viaLabel: true,
} as const;
export type ActivityRow = Prisma.ActivityEventGetPayload<{ select: typeof activityRowSelect }>;

// Events as they read today: whether each subject still exists, and never the
// title of a page that became private. Shared with the audit log (H7 FR-27).
export async function activityItems(workspaceId: string, page: readonly ActivityRow[]): Promise<ActivityItem[]> {
  const idsOf = (type: ActivitySubjectType) => [...new Set(page.filter((row) => row.subjectType === type).map((row) => row.subjectId))];
  const summaryOf = (row: (typeof page)[number]) => (row.summary ?? null) as ActivitySummary | null;
  const commentDiscussionIds = page
    .filter((row) => row.subjectType === "COMMENT" || row.subjectType === "QUESTION")
    .map((row) => summaryOf(row)?.discussionId)
    .filter((id): id is string => typeof id === "string");
  const discussionIds = [...new Set([...idsOf("DISCUSSION"), ...commentDiscussionIds])];

  // A question's subject is its comment's id.
  const commentIds = [...new Set([...idsOf("COMMENT"), ...idsOf("QUESTION")])];
  const [discussions, comments, decisions, members, channels, polls, pages, tasks, projects, cycles, integrations, automations, teams, imports] = await Promise.all([
    discussionIds.length
      ? prisma.discussion.findMany({ where: { workspaceId, id: { in: discussionIds } }, select: { id: true, title: true } })
      : [],
    commentIds.length
      ? prisma.comment.findMany({ where: { workspaceId, id: { in: commentIds } }, select: { id: true } })
      : [],
    idsOf("DECISION").length
      ? prisma.decision.findMany({ where: { workspaceId, id: { in: idsOf("DECISION") }, deletedAt: null }, select: { id: true } })
      : [],
    idsOf("MEMBER").length
      ? prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: idsOf("MEMBER") } }, select: { userId: true } })
      : [],
    // Events exist only for public channels and non-private polls (H3 FR-64).
    idsOf("CHANNEL").length
      ? prisma.conversation.findMany({ where: { workspaceId, id: { in: idsOf("CHANNEL") }, kind: "PUBLIC_CHANNEL" }, select: { id: true } })
      : [],
    idsOf("POLL").length
      ? prisma.poll.findMany({ where: { workspaceId, id: { in: idsOf("POLL") } }, select: { id: true } })
      : [],
    // Events exist only for non-private pages (H4 FR-70); one made private
    // or trashed since stays in the feed without its link or title.
    idsOf("PAGE").length
      ? prisma.page.findMany({ where: { workspaceId, id: { in: idsOf("PAGE") } }, select: { id: true, access: true, archivedAt: true } })
      : [],
    // Work (H5 FR-76): a deleted task, project, connection or rule keeps its event without a link.
    idsOf("TASK").length
      ? prisma.task.findMany({ where: { workspaceId, id: { in: idsOf("TASK") } }, select: { id: true } })
      : [],
    idsOf("PROJECT").length
      ? prisma.project.findMany({ where: { workspaceId, id: { in: idsOf("PROJECT") } }, select: { id: true } })
      : [],
    idsOf("CYCLE").length
      ? prisma.cycle.findMany({ where: { workspaceId, id: { in: idsOf("CYCLE") } }, select: { id: true } })
      : [],
    idsOf("INTEGRATION").length
      ? prisma.gitHubConnection.findMany({ where: { workspaceId, id: { in: idsOf("INTEGRATION") } }, select: { id: true } })
      : [],
    idsOf("AUTOMATION").length
      ? prisma.automation.findMany({ where: { workspaceId, id: { in: idsOf("AUTOMATION") } }, select: { id: true } })
      : [],
    // Enterprise (H7 FR-78): an archived team keeps its link; an undone import keeps its event.
    idsOf("TEAM").length
      ? prisma.team.findMany({ where: { workspaceId, id: { in: idsOf("TEAM") } }, select: { id: true } })
      : [],
    idsOf("IMPORT").length
      ? prisma.importJob.findMany({ where: { workspaceId, id: { in: idsOf("IMPORT") } }, select: { id: true } })
      : [],
  ]);
  const privatePages = new Set(pages.filter((page) => page.access === "PRIVATE").map((page) => page.id));
  const discussionById = new Map(discussions.map((d) => [d.id, d]));
  const existing = {
    DISCUSSION: new Set(discussions.map((d) => d.id)),
    COMMENT: new Set(comments.map((c) => c.id)),
    QUESTION: new Set(comments.map((c) => c.id)),
    DECISION: new Set(decisions.map((d) => d.id)),
    MEMBER: new Set(members.map((m) => m.userId)),
    CHANNEL: new Set(channels.map((c) => c.id)),
    POLL: new Set(polls.map((p) => p.id)),
    PAGE: new Set(pages.filter((page) => page.access !== "PRIVATE" && !page.archivedAt).map((page) => page.id)),
    TASK: new Set(tasks.map((task) => task.id)),
    PROJECT: new Set(projects.map((project) => project.id)),
    CYCLE: new Set(cycles.map((cycle) => cycle.id)),
    INTEGRATION: new Set(integrations.map((connection) => connection.id)),
    AUTOMATION: new Set(automations.map((automation) => automation.id)),
    TEAM: new Set(teams.map((team) => team.id)),
    IMPORT: new Set(imports.map((job) => job.id)),
  };

  return page.map((row): ActivityItem => {
    const stored = summaryOf(row);
    // A page that became private keeps its event, never its title (NFR-2).
    const summary = row.subjectType === "PAGE" && privatePages.has(row.subjectId) ? { private: true } : stored;
    const discussionId = row.subjectType === "DISCUSSION" ? row.subjectId : row.subjectType === "COMMENT" || row.subjectType === "QUESTION" ? summary?.discussionId : undefined;
    const discussion = typeof discussionId === "string" ? discussionById.get(discussionId) ?? null : null;
    return {
      id: row.id,
      kind: row.kind,
      createdAt: row.createdAt,
      actor: { id: row.actorUserId, label: row.actorLabel },
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      available: row.subjectType === "WORKSPACE" || existing[row.subjectType].has(row.subjectId),
      discussion,
      summary,
      via: row.via && row.via !== "APP" ? { kind: row.via, label: row.viaLabel } : null,
    };
  });
}

export const activityService = {
  async listByWorkspace(userId: string, input: ListActivityInput): Promise<{ items: ActivityItem[]; nextCursor: string | null }> {
    const membership = await prisma.workspaceMember.findFirst({
      where: fullMemberWhere(input.workspaceId, userId),
      select: { id: true },
    });
    if (!membership) throw new AppError("NOT_FOUND", "Workspace not found.");
    return this.pageFor(input);
  },

  // The feed every full member sees, for a caller whose access the REST API
  // has already checked (a workspace token has no person, H7 FR-36).
  async pageFor(input: ListActivityInput): Promise<{ items: ActivityItem[]; nextCursor: string | null }> {
    // Keyset pagination on (createdAt, id). The cursor must be an event of this
    // workspace, so a cursor from elsewhere can neither leak nor shift results.
    let after: { createdAt: Date; id: string } | null = null;
    if (input.cursor) {
      after = await prisma.activityEvent.findFirst({
        where: { id: input.cursor, workspaceId: input.workspaceId },
        select: { createdAt: true, id: true },
      });
      if (!after) throw new AppError("BAD_REQUEST", "Invalid cursor.");
    }

    const rows = await prisma.activityEvent.findMany({
      where: {
        workspaceId: input.workspaceId,
        ...(input.filter !== "all" ? { kind: { in: KINDS_BY_FILTER[input.filter] } } : {}),
        ...(after
          ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.take + 1,
      select: activityRowSelect,
    });
    const page = rows.slice(0, input.take);
    const items = await activityItems(input.workspaceId, page);

    return { items, nextCursor: rows.length > input.take ? page[page.length - 1]?.id ?? null : null };
  },
};
