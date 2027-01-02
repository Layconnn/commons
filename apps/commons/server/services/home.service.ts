import type { DismissNeedsInput, NeedsYouInput } from "@repo/validators/home";
import type { PremiseFindingRow } from "@repo/validators/premise";

import { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { emitLive } from "../live/publish";
import { zoneDay } from "./decision-reminders.service";
import { messageNeeds } from "./home.message-needs";
import { pageMentionNeeds } from "./home.page-mentions";
import { pageTaskNeeds } from "./home.page-tasks";
import { verificationNeeds } from "./home.page-verification";
import { reminderNeeds } from "./home.reminder-needs";
import { taskNeeds } from "./home.task-needs";
import { hasFullMember } from "../enterprise/membership";
import { findingsForHome } from "../premises/open-findings";
import { notHeldSql, notHeldWhere } from "../two-step/context";

// "Needs you": what is waiting on a member across all their workspaces.
// Each provider returns items of one kind; the Home combines and orders them.
// Later features (decision reviews, revisit dates, open questions) add a
// provider here without changing the endpoint or the UI (FR-6).

export type NeedKind =
  | "REVIEW_REQUESTED" | "MENTION" | "REPLY" | "PROPOSAL_WAITING" | "OWN_PROPOSAL"
  // Signature depth (H2 FRD, FR-23, FR-27; TDD, Background work).
  | "REVISIT" | "OUTCOME_REVIEW" | "QUESTION"
  // Real time (H3 FRD, FR-24, FR-46): unread direct messages, mentions in
  // conversations, and reminders that fired.
  | "DIRECT_MESSAGE" | "MESSAGE_MENTION" | "REMINDER"
  // Knowledge (H4 FRD, FR-38, FR-60, FR-69): mentions and comments in pages,
  // pages to review, and action items.
  | "PAGE_MENTION" | "PAGE_REVIEW" | "PAGE_TASK"
  // Work (H5 FRD, FR-11): my open tasks due today or overdue.
  | "TASK";

export type NeedItem = {
  id: string;
  kind: NeedKind;
  workspace: { id: string; name: string };
  title: string;
  // The person behind the item: who mentioned or replied, or who proposed.
  actor: string | null;
  // Exactly one is set, for the link.
  discussionId: string | null;
  decisionId: string | null;
  at: Date;
  // Notification-based items can be marked done; proposals leave when decided.
  notificationId: string | null;
  // What the card shows without opening the item (dashboard redesign, Home
  // v2): the words of a mention or reply, or a proposal's outcome, reasoning
  // and review progress. Plain text, shortened.
  excerpt: string | null;
  outcome: string | null;
  rationale: string | null;
  reviews: { approved: number; requested: number } | null;
  // For acting from Home (#181): the proposal version a review answers, and
  // the comment a reply goes under (null for a reply to the discussion).
  decisionVersion: number | null;
  replyToCommentId: string | null;
  // Real time (H3): the conversation and message an item opens, and the
  // reminder its Done and Snooze act on.
  conversationId?: string | null;
  messageId?: string | null;
  reminderId?: string | null;
  // Knowledge (H4): the page an item opens (with discussionId and decisionId
  // null), and the block or action item it is about.
  pageId?: string | null;
  blockId?: string | null;
  // The action item (PAGE_TASK), or the task (H5 TASK, with pageId null).
  taskId?: string | null;
  // Work (H5): the task's key, for its address.
  taskKey?: string | null;
};

// Replies nest at most this deep (comment service); a reply to a comment at
// the limit goes beside it, under the same parent.
const MAX_COMMENT_DEPTH = 8;

function replyTarget(comment: { id: string; depth: number; parentCommentId: string | null } | null) {
  if (!comment) return null;
  return comment.depth < MAX_COMMENT_DEPTH ? comment.id : comment.parentCommentId;
}

const EXCERPT_LENGTH = 240;

// Markdown reads badly as a one-paragraph preview: drop the syntax, keep the words.
export function plainExcerpt(text: string | null | undefined, length = EXCERPT_LENGTH): string | null {
  if (!text) return null;
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|~~|[*`]/g, "")
    // A single underscore is emphasis only around a phrase; inside a word or
    // a username (@maya_okafor) it stays.
    .replace(/(^|[\s(])_(?=\S)([^_]*?\S)_(?=$|[\s).,!?:;])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > length ? `${plain.slice(0, length - 1).trimEnd()}…` : plain;
}

const noDetail = { excerpt: null, outcome: null, rationale: null, reviews: null, decisionVersion: null, replyToCommentId: null };

// today: the viewer's calendar day (their digest time zone, UTC if unset), at
// 00:00 UTC like stored dates, for revisit and outcome review due dates.
export type ProviderContext = { userId: string; now: Date; today: Date };
type Provider = (context: ProviderContext) => Promise<NeedItem[]>;
// Providers in their own modules (real time rows 3 and 7) use this type.
export type NeedProvider = Provider;

const PROVIDER_LIMIT = 100;
// A proposal waiting longer than this is urgent (FR-2).
export const WAITING_URGENT_MS = 2 * 24 * 60 * 60 * 1000;

const label = (user: { name: string | null; username: string } | null) => (user ? user.name?.trim() || user.username : null);

// Notifications only count while the recipient is still a member.
function unreadNotifications(userId: string, type: "MENTION" | "COMMENT_CREATED", discussionAuthorId?: string) {
  return prisma.notification.findMany({
    where: {
      recipientUserId: userId,
      type,
      readAt: null,
      workspace: { members: hasFullMember(userId) },
      discussionId: { not: null },
      ...(discussionAuthorId ? { discussion: { authorId: discussionAuthorId } } : {}),
    },
    orderBy: { id: "desc" },
    take: PROVIDER_LIMIT,
    select: {
      id: true, createdAt: true, discussionId: true,
      workspace: { select: { id: true, name: true } },
      discussion: { select: { title: true, body: true } },
      comment: { select: { id: true, body: true, depth: true, parentCommentId: true } },
      actor: { select: { name: true, username: true } },
    },
  });
}

const mentions: Provider = async ({ userId }) =>
  (await unreadNotifications(userId, "MENTION")).map((n) => ({
    id: `mention:${n.id}`, kind: "MENTION", workspace: n.workspace, title: n.discussion?.title ?? "A discussion",
    actor: label(n.actor), discussionId: n.discussionId, decisionId: null, at: n.createdAt, notificationId: n.id,
    ...noDetail, excerpt: plainExcerpt(n.comment?.body ?? n.discussion?.body), replyToCommentId: replyTarget(n.comment),
  }));

// Replies in discussions the user started (reply notifications go to every member).
const replies: Provider = async ({ userId }) =>
  (await unreadNotifications(userId, "COMMENT_CREATED", userId)).map((n) => ({
    id: `reply:${n.id}`, kind: "REPLY", workspace: n.workspace, title: n.discussion?.title ?? "A discussion",
    actor: label(n.actor), discussionId: n.discussionId, decisionId: null, at: n.createdAt, notificationId: n.id,
    ...noDetail, excerpt: plainExcerpt(n.comment?.body), replyToCommentId: replyTarget(n.comment),
  }));

// A proposal's outcome, reasoning and how many of the requested reviewers
// approved (withdrawn requests do not count).
const proposalDetail = {
  version: true,
  outcome: true,
  rationale: true,
  reviews: { where: { state: { not: "WITHDRAWN" as const } }, select: { state: true } },
};

function detailOf(decision: { version: number; outcome: string | null; rationale: string | null; reviews: Array<{ state: string }> }) {
  return {
    decisionVersion: decision.version,
    replyToCommentId: null,
    excerpt: null,
    outcome: plainExcerpt(decision.outcome),
    rationale: plainExcerpt(decision.rationale),
    reviews: decision.reviews.length
      ? { approved: decision.reviews.filter((review) => review.state === "APPROVED" || review.state === "DISAGREE_COMMIT").length, requested: decision.reviews.length }
      : null,
  };
}

// Reviews the user was asked for and has not answered, on open proposals
// (decision reviews, FR-14). They leave when answered, withdrawn or closed.
const reviewRequests: Provider = async ({ userId }) =>
  (await prisma.decisionReview.findMany({
    where: {
      reviewerId: userId,
      state: "PENDING",
      decision: { status: "PROPOSED", deletedAt: null },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: { updatedAt: "asc" },
    take: PROVIDER_LIMIT,
    select: {
      id: true, updatedAt: true, requestedByLabel: true,
      decision: { select: { id: true, question: true, ...proposalDetail } },
      workspace: { select: { id: true, name: true } },
    },
  })).map((r) => ({
    id: `review:${r.id}`, kind: "REVIEW_REQUESTED", workspace: r.workspace, title: r.decision.question,
    actor: r.requestedByLabel, discussionId: null, decisionId: r.decision.id, at: r.updatedAt, notificationId: null,
    ...detailOf(r.decision),
  }));

// Proposals someone else made, in workspaces where the user can finalize them.
// A proposal the user was asked to review shows once, as a review request.
const proposalsWaiting: Provider = async ({ userId }) =>
  (await prisma.decision.findMany({
    where: {
      status: "PROPOSED",
      deletedAt: null,
      NOT: [{ createdById: userId }, { reviews: { some: { reviewerId: userId, state: "PENDING" } } }],
      // membership: full (managers only)
      workspace: { members: { some: { userId, role: { in: ["OWNER", "ADMIN"] }, ...notHeldWhere(userId) } } },
    },
    orderBy: { createdAt: "asc" },
    take: PROVIDER_LIMIT,
    select: { id: true, question: true, createdAt: true, createdByLabel: true, ...proposalDetail, workspace: { select: { id: true, name: true } } },
  })).map((d) => ({
    id: `waiting:${d.id}`, kind: "PROPOSAL_WAITING", workspace: d.workspace, title: d.question,
    actor: d.createdByLabel, discussionId: null, decisionId: d.id, at: d.createdAt, notificationId: null,
    ...detailOf(d),
  }));

const ownProposals: Provider = async ({ userId }) =>
  (await prisma.decision.findMany({
    where: { status: "PROPOSED", deletedAt: null, createdById: userId, workspace: { members: hasFullMember(userId) } },
    orderBy: { createdAt: "asc" },
    take: PROVIDER_LIMIT,
    select: { id: true, question: true, createdAt: true, createdByLabel: true, ...proposalDetail, workspace: { select: { id: true, name: true } } },
  })).map((d) => ({
    id: `own:${d.id}`, kind: "OWN_PROPOSAL", workspace: d.workspace, title: d.question,
    actor: d.createdByLabel, discussionId: null, decisionId: d.id, at: d.createdAt, notificationId: null,
    ...detailOf(d),
  }));

// Revisits and outcome reviews due on decisions the viewer owns (FR-23,
// FR-27). Read from the due dates, not from the reminders, so recording the
// revisit or outcome clears the item at once (TDD, Background work).
const followThroughSelect = {
  id: true, question: true, outcome: true, version: true, revisitAt: true, outcomeReviewAt: true,
  workspace: { select: { id: true, name: true } },
} as const;

const revisitsDue: Provider = async ({ userId, today }) =>
  (await prisma.decision.findMany({
    where: {
      ownerId: userId, deletedAt: null, status: { in: ["PROPOSED", "DECIDED"] }, revisitAt: { lte: today },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: { revisitAt: "asc" },
    take: PROVIDER_LIMIT,
    select: followThroughSelect,
  })).map((d) => ({
    id: `revisit:${d.id}`, kind: "REVISIT", workspace: d.workspace, title: d.question,
    actor: null, discussionId: null, decisionId: d.id, at: d.revisitAt!, notificationId: null,
    ...noDetail, outcome: plainExcerpt(d.outcome), decisionVersion: d.version,
  }));

const outcomeReviewsDue: Provider = async ({ userId, today }) =>
  (await prisma.decision.findMany({
    where: {
      ownerId: userId, deletedAt: null, status: "DECIDED", outcomeReviewAt: { lte: today },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: { outcomeReviewAt: "asc" },
    take: PROVIDER_LIMIT,
    select: followThroughSelect,
  })).map((d) => ({
    id: `outcome:${d.id}`, kind: "OUTCOME_REVIEW", workspace: d.workspace, title: d.question,
    actor: null, discussionId: null, decisionId: d.id, at: d.outcomeReviewAt!, notificationId: null,
    ...noDetail, outcome: plainExcerpt(d.outcome), decisionVersion: d.version,
  }));

// Open questions the viewer asked more than two days ago that have replies:
// time to mark one as the answer (TDD, Background work).
export const QUESTION_NUDGE_MS = 2 * 24 * 60 * 60 * 1000;

const openQuestions: Provider = async ({ userId, now }) =>
  (await prisma.commentQuestion.findMany({
    where: {
      askerId: userId, answeredAt: null, createdAt: { lt: new Date(now.getTime() - QUESTION_NUDGE_MS) },
      comment: { replies: { some: {} } },
      discussion: { workspace: { members: hasFullMember(userId) } },
    },
    orderBy: { createdAt: "asc" },
    take: PROVIDER_LIMIT,
    select: {
      id: true, createdAt: true, discussionId: true,
      discussion: { select: { title: true, workspace: { select: { id: true, name: true } } } },
      comment: { select: { id: true, body: true } },
    },
  })).map((q) => ({
    id: `question:${q.id}`, kind: "QUESTION", workspace: q.discussion.workspace, title: q.discussion.title,
    actor: null, discussionId: q.discussionId, decisionId: null, at: q.createdAt, notificationId: null,
    ...noDetail, excerpt: plainExcerpt(q.comment.body), replyToCommentId: q.comment.id,
  }));

const PROVIDERS: Provider[] = [
  reviewRequests, mentions, replies, proposalsWaiting, ownProposals, revisitsDue, outcomeReviewsDue, openQuestions,
  // H3 slots (needsYou sources): real-time rows replace their own placeholder with one line.
  messageNeeds,
  reminderNeeds,
  // /H3 slots
  // H4 slots (needsYou sources): knowledge rows fill their own provider's body; the list is complete.
  pageMentionNeeds,
  verificationNeeds,
  pageTaskNeeds,
  // /H4 slots
  // H5 slots (needsYou sources): work rows fill their own provider's body; the list is complete.
  taskNeeds,
  // /H5 slots
];

// Review requests, then revisits and outcome reviews due, then mentions,
// then proposals waiting more than two days, then replies and open
// questions, then newer proposals, then the user's own proposals (FR-2;
// signature depth TDD). Notifications are newest first; proposals and due
// dates longest-waiting first.
export function rankNeeds(items: NeedItem[], now: Date): NeedItem[] {
  const rank = (item: NeedItem) => {
    if (item.kind === "REVIEW_REQUESTED") return -2;
    if (item.kind === "REVISIT" || item.kind === "OUTCOME_REVIEW" || item.kind === "REMINDER" || item.kind === "PAGE_TASK" || item.kind === "PAGE_REVIEW" || item.kind === "TASK") return -1;
    if (item.kind === "MENTION" || item.kind === "MESSAGE_MENTION" || item.kind === "DIRECT_MESSAGE" || item.kind === "PAGE_MENTION") return 0;
    if (item.kind === "PROPOSAL_WAITING") return now.getTime() - item.at.getTime() > WAITING_URGENT_MS ? 1 : 3;
    if (item.kind === "REPLY" || item.kind === "QUESTION") return 2;
    return 4;
  };
  return [...items].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank) return byRank;
    // Due dates (revisits, outcome reviews, action items) longest-waiting first too.
    const proposal = a.kind === "PROPOSAL_WAITING" || a.kind === "OWN_PROPOSAL" || a.kind === "REVIEW_REQUESTED" || a.kind === "REVISIT" || a.kind === "OUTCOME_REVIEW" || a.kind === "PAGE_TASK" || a.kind === "TASK";
    return proposal ? a.at.getTime() - b.at.getTime() : b.at.getTime() - a.at.getTime();
  });
}

const HOME_LIMIT = 20;

export const homeService = {
  async needsYou(userId: string, input: NeedsYouInput, now = new Date()): Promise<{ items: NeedItem[]; total: number; premiseFindings?: PremiseFindingRow[] }> {
    const preference = await prisma.userPreference.findUnique({ where: { userId }, select: { timeZone: true } });
    const today = zoneDay(now, preference?.timeZone);
    const [groups, findings] = await Promise.all([
      Promise.all(PROVIDERS.map((provider) => provider({ userId, now, today }))),
      // A public premise belongs to no workspace, so its findings stand beside the items (Public Premises FR-18).
      findingsForHome(userId),
    ]);
    const ranked = rankNeeds(groups.flat(), now);
    return { items: input.all ? ranked : ranked.slice(0, HOME_LIMIT), total: ranked.length, ...(findings.length ? { premiseFindings: findings } : {}) };
  },

  // Marks notification-based items done. Only the user's own notifications of
  // the kinds Home shows are touched; anything else is ignored.
  async pulse(userId: string): Promise<{ workspaces: WorkspacePulse[] }> {
    return { workspaces: await workspacePulse(userId) };
  },

  async recentDecisions(userId: string): Promise<{ decisions: RecentDecision[] }> {
    return { decisions: await recentDecisions(userId) };
  },

  async reasons(userId: string): Promise<HomeReasons> {
    return relyOn(userId);
  },

  async dismiss(userId: string, input: DismissNeedsInput): Promise<{ dismissed: number }> {
    const result = await prisma.notification.updateMany({
      // Knowledge (H4 FR-38): mentions and comments in pages are items too.
      where: { id: { in: input.notificationIds }, recipientUserId: userId, readAt: null, type: { in: ["MENTION", "COMMENT_CREATED", "PAGE_MENTION", "PAGE_COMMENT"] }, ...notHeldWhere(userId) },
      data: { readAt: new Date() },
    });
    emitLive({ k: "home.dismissed", u: userId, by: userId });
    return { dismissed: result.count };
  },

  // Marks every mention and every reply in the user's own discussions done:
  // exactly the notification items Needs you shows.
  async dismissAll(userId: string): Promise<{ dismissed: number }> {
    const now = new Date();
    const [mentioned, replied] = await prisma.$transaction([
      prisma.notification.updateMany({
        where: { recipientUserId: userId, readAt: null, type: { in: ["MENTION", "PAGE_MENTION", "PAGE_COMMENT"] }, ...notHeldWhere(userId) },
        data: { readAt: now },
      }),
      prisma.notification.updateMany({
        where: { recipientUserId: userId, readAt: null, type: "COMMENT_CREATED", discussion: { authorId: userId }, ...notHeldWhere(userId) },
        data: { readAt: now },
      }),
    ]);
    emitLive({ k: "home.dismissed", u: userId, by: userId });
    return { dismissed: mentioned.count + replied.count };
  },
};

// ---------------------------------------------------------------------------
// "What we rely on" (arch redesign FRD, FR-25): the reasons written on the
// decisions in force, in every workspace of the member, by the state a person
// gave them. Proposals and replaced decisions do not count.
// ---------------------------------------------------------------------------

const GAVE_WAY_SHOWN = 3;

export type HomeReasons = {
  holding: number;
  failed: number;
  // The latest to be marked as failed.
  gaveWay: Array<{ id: string; text: string; decision: { id: string; workspaceId: string; question: string } }>;
};

async function relyOn(userId: string): Promise<HomeReasons> {
  const inForce = { decision: { status: "DECIDED" as const, deletedAt: null, workspace: { members: hasFullMember(userId) } } };
  const [groups, gaveWay] = await Promise.all([
    prisma.decisionAssumption.groupBy({ by: ["state"], where: inForce, _count: { _all: true } }),
    prisma.decisionAssumption.findMany({
      where: { ...inForce, state: "FAILED" },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: GAVE_WAY_SHOWN,
      select: { id: true, text: true, decision: { select: { id: true, workspaceId: true, question: true } } },
    }),
  ]);
  const count = (state: "HOLDING" | "FAILED") => groups.find((group) => group.state === state)?._count._all ?? 0;
  return { holding: count("HOLDING"), failed: count("FAILED"), gaveWay };
}

// ---------------------------------------------------------------------------
// Workspace pulse (FR-7): the last seven days of each workspace, from the
// event log. Days are rolling 24-hour windows ending now, so the series needs
// no time zone and "today" is always the last bar.
// ---------------------------------------------------------------------------

export const PULSE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type WorkspacePulse = {
  id: string;
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  lastActivityAt: Date | null;
  decisionsFinalized: number;
  discussionsStarted: number;
  replies: number;
  activePeople: number;
  openProposals: number;
  // Open questions in the workspace (signature depth FRD, FR-8).
  openQuestions: number;
  // Events per day, oldest first; the last entry is the most recent 24 hours.
  daily: number[];
};

type PulseRow = {
  workspace_id: string; name: string; role: WorkspacePulse["role"]; last_activity_at: Date | null;
  decisions_finalized: number; discussions_started: number; replies: number; active_people: number;
};
type DailyRow = { workspace_id: string; days_ago: number; events: number };

export async function workspacePulse(userId: string, now = new Date()): Promise<WorkspacePulse[]> {
  const since = new Date(now.getTime() - PULSE_DAYS * DAY_MS);
  // Event times are stored as UTC wall-clock timestamps without a zone, and
  // Prisma sends a Date the same way, so compare them as plain timestamps.
  // Casting to timestamptz would read the parameter in the session's time
  // zone and shift "now" whenever that zone is not UTC.
  const [rows, daily, proposals, questions] = await Promise.all([
    prisma.$queryRaw<PulseRow[]>`
      SELECT w."id" AS workspace_id, w."name", m."role"::text AS role,
        (SELECT max(e."createdAt") FROM "ActivityEvent" e WHERE e."workspaceId" = w."id") AS last_activity_at,
        count(r."id") FILTER (WHERE r."kind" = 'DECISION_FINALIZED')::int AS decisions_finalized,
        count(r."id") FILTER (WHERE r."kind" = 'DISCUSSION_CREATED')::int AS discussions_started,
        count(r."id") FILTER (WHERE r."kind" = 'COMMENT_CREATED')::int AS replies,
        count(DISTINCT r."actorUserId")::int AS active_people
      FROM "WorkspaceMember" m -- membership: full
      JOIN "Workspace" w ON w."id" = m."workspaceId"
      LEFT JOIN "ActivityEvent" r ON r."workspaceId" = w."id" AND r."createdAt" > ${since}::timestamp AND r."createdAt" <= ${now}::timestamp
      WHERE m."userId" = ${userId} AND m."role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`m."workspaceId"`)}
      GROUP BY w."id", w."name", m."role"`,
    prisma.$queryRaw<DailyRow[]>`
      SELECT e."workspaceId" AS workspace_id,
        floor(extract(epoch FROM (${now}::timestamp - e."createdAt")) / 86400)::int AS days_ago,
        count(*)::int AS events
      FROM "ActivityEvent" e
      JOIN "WorkspaceMember" m ON m."workspaceId" = e."workspaceId" AND m."userId" = ${userId} AND m."role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`m."workspaceId"`)} -- membership: full
      WHERE e."createdAt" > ${since}::timestamp AND e."createdAt" <= ${now}::timestamp
      GROUP BY 1, 2`,
    prisma.decision.groupBy({
      by: ["workspaceId"],
      where: { status: "PROPOSED", deletedAt: null, workspace: { members: hasFullMember(userId) } },
      _count: { _all: true },
    }),
    prisma.commentQuestion.groupBy({
      by: ["workspaceId"],
      where: { answeredAt: null, discussion: { workspace: { members: hasFullMember(userId) } } },
      _count: { _all: true },
    }),
  ]);

  const openByWorkspace = new Map(proposals.map((p) => [p.workspaceId, p._count._all]));
  const questionsByWorkspace = new Map(questions.map((q) => [q.workspaceId, q._count._all]));
  const dailyByWorkspace = new Map<string, number[]>();
  for (const row of daily) {
    const series = dailyByWorkspace.get(row.workspace_id) ?? Array<number>(PULSE_DAYS).fill(0);
    const index = PULSE_DAYS - 1 - row.days_ago;
    if (index >= 0 && index < PULSE_DAYS) series[index]! += row.events;
    dailyByWorkspace.set(row.workspace_id, series);
  }

  return rows
    .map((row) => ({
      id: row.workspace_id,
      name: row.name,
      role: row.role,
      lastActivityAt: row.last_activity_at,
      decisionsFinalized: row.decisions_finalized,
      discussionsStarted: row.discussions_started,
      replies: row.replies,
      activePeople: row.active_people,
      openProposals: openByWorkspace.get(row.workspace_id) ?? 0,
      openQuestions: questionsByWorkspace.get(row.workspace_id) ?? 0,
      daily: dailyByWorkspace.get(row.workspace_id) ?? Array<number>(PULSE_DAYS).fill(0),
    }))
    // Busiest first: the most recent activity, then name; never-active last.
    .sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Decided this week (FR-10): decisions finalized or superseded in the last
// seven days across the user's workspaces, newest first.
// ---------------------------------------------------------------------------

export const RECENT_DECISIONS_LIMIT = 10;

export type RecentDecision = {
  decisionId: string;
  workspace: { id: string; name: string };
  question: string;
  action: "FINALIZED" | "SUPERSEDED";
  // Who finalized it or replaced it.
  actor: string;
  at: Date;
  // For a superseded decision: what replaced it, when it still exists.
  replacement: { id: string; question: string } | null;
  // How many files it has; never their content (file uploads PRD, FR-10).
  files: number;
  // The outcome in a line, for Home's "This week" (plain text, shortened).
  outcome: string | null;
};

// The window is seven days for Home; the daily digest asks for one.
export async function recentDecisions(userId: string, now = new Date(), windowMs = PULSE_DAYS * DAY_MS): Promise<RecentDecision[]> {
  const since = new Date(now.getTime() - windowMs);
  const events = await prisma.activityEvent.findMany({
    where: {
      kind: { in: ["DECISION_FINALIZED", "DECISION_SUPERSEDED"] },
      createdAt: { gt: since, lte: now },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
    select: { kind: true, subjectId: true, actorLabel: true, createdAt: true, summary: true, workspace: { select: { id: true, name: true } } },
  });

  // One entry per decision: its latest event in the window.
  const latest = new Map<string, (typeof events)[number]>();
  for (const event of events) if (!latest.has(event.subjectId)) latest.set(event.subjectId, event);
  const replacementIds = [...latest.values()]
    .map((event) => (event.summary as { replacementDecisionId?: unknown } | null)?.replacementDecisionId)
    .filter((id): id is string => typeof id === "string");
  const decisions = await prisma.decision.findMany({
    where: { id: { in: [...latest.keys(), ...replacementIds] }, deletedAt: null },
    select: { id: true, question: true, outcome: true, _count: { select: { attachments: true } } },
  });
  const live = new Map(decisions.map((decision) => [decision.id, decision]));

  const result: RecentDecision[] = [];
  for (const event of latest.values()) {
    const decision = live.get(event.subjectId);
    if (!decision) continue; // deleted since
    const replacementId = (event.summary as { replacementDecisionId?: unknown } | null)?.replacementDecisionId;
    const replacement = typeof replacementId === "string" ? live.get(replacementId) ?? null : null;
    result.push({
      decisionId: decision.id,
      workspace: event.workspace,
      question: decision.question,
      action: event.kind === "DECISION_SUPERSEDED" ? "SUPERSEDED" : "FINALIZED",
      actor: event.actorLabel,
      at: event.createdAt,
      replacement: event.kind === "DECISION_SUPERSEDED" && replacement ? { id: replacement.id, question: replacement.question } : null,
      files: decision._count.attachments,
      outcome: plainExcerpt(decision.outcome, 140),
    });
    if (result.length === RECENT_DECISIONS_LIMIT) break;
  }
  return result;
}
