import type { z } from "zod";

import type {
  restDecision,
  restDecisionDetail,
  restDecisionsQuery,
  restDiscussion,
  restDiscussionDetail,
  restListQuery,
  restMember,
  restPage,
  restTask,
  restTaskDetail,
  restTasksQuery,
  restTeam,
} from "@repo/validators/enterprise";
import type { ActionVia, Prisma } from "../../app/generated/prisma/client";

import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { formatKey } from "../../lib/work/keys";
import { prisma, prismaTx } from "../db/prisma";
import { fullMemberWhere } from "../enterprise/membership";
import { readablePageWhere } from "../pages/page.access";
import { activityActorLabel } from "../services/activity.service";
import { canReadConversation } from "../services/conversation.access";
import { readTemplateFields } from "../services/decision-record";
import { pageBodyMarkdown } from "../services/page-export.service";
import type { RestActor } from "./auth";
import { notFound } from "./errors";
import { keyset, toPage, type Page } from "./paging";

// What the REST API reads (H7 TDD, API; FRD FR-35, FR-36). The router has
// already checked that the token works in this workspace. Decisions,
// discussions, replies, tasks, members and teams read the same for every full
// member, so both kinds of token share these queries; where reading depends on
// the person, pages and conversations, a personal token uses their own access
// and a workspace token only what every full member can read: pages that are
// not private nor in a private database, and public channels. Nothing here
// returns an email address.

export type Scope = { actor: RestActor; workspaceId: string; origin: string };
type ListQuery = z.infer<typeof restListQuery>;
type RestDecision = z.infer<typeof restDecision>;
type Via = { via?: ActionVia | null };

const iso = (value: Date) => value.toISOString();
const isoOrNull = (value: Date | null) => value?.toISOString() ?? null;
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
const personSelect = { id: true, name: true, username: true } as const;
type Person = { id: string; name: string | null; username: string };
const person = (user: Person, { via }: Via = {}) => ({ id: user.id, name: activityActorLabel(user), ...(via !== undefined ? { via: via ?? "APP" } : {}) });

const link = ({ origin, workspaceId }: Scope, path: string) => `${origin}/workspace/${workspaceId}/${path}`;
const teamSelect = { select: { id: true, handle: true } } as const;
// A team by its id or its handle.
const ofTeam = (team: string | undefined) => (team ? { team: { OR: [{ id: team }, { handle: team }] } } : {});

// ---------------------------------------------------------------------------
// Members and teams
// ---------------------------------------------------------------------------

export async function listMembers({ workspaceId }: Scope, query: ListQuery): Promise<Page<z.infer<typeof restMember>>> {
  const rows = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), ...keyset(query.cursor) },
    select: { id: true, role: true, createdAt: true, user: { select: personSelect } },
    orderBy: { id: "desc" },
    take: query.limit + 1,
  });
  return toPage(rows, query.limit, (row) => ({ id: row.user.id, name: activityActorLabel(row.user), username: row.user.username, role: row.role, joinedAt: iso(row.createdAt) }));
}

export async function listTeams({ workspaceId }: Scope, query: ListQuery): Promise<Page<z.infer<typeof restTeam>>> {
  const rows = await prisma.team.findMany({
    where: { workspaceId, ...keyset(query.cursor) },
    select: { id: true, handle: true, name: true, description: true, archivedAt: true, _count: { select: { members: true } } },
    orderBy: { id: "desc" },
    take: query.limit + 1,
  });
  return toPage(rows, query.limit, (row) => ({ id: row.id, handle: row.handle, name: row.name, description: row.description, memberCount: row._count.members, archived: row.archivedAt !== null }));
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

const decisionSelect = {
  id: true, number: true, workspaceId: true, question: true, outcome: true, rationale: true, type: true, status: true,
  createdById: true, createdByLabel: true, createdVia: true, createdAt: true, updatedAt: true, decidedAt: true, finalizedAuthority: true,
  owner: { select: personSelect }, team: teamSelect,
} as const satisfies Prisma.DecisionSelect;
type DecisionRow = Prisma.DecisionGetPayload<{ select: typeof decisionSelect }>;

function decisionView(scope: Scope, row: DecisionRow): RestDecision {
  return {
    id: row.id, number: row.number, workspaceId: row.workspaceId, question: row.question, outcome: row.outcome, rationale: row.rationale,
    type: row.type, status: row.status, owner: row.owner ? person(row.owner) : null, team: row.team,
    createdBy: { id: row.createdById, name: row.createdByLabel, via: row.createdVia ?? "APP" },
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), decidedAt: isoOrNull(row.decidedAt), authority: row.finalizedAuthority,
    url: link(scope, `decisions/${row.id}`),
  };
}

export async function listDecisions(scope: Scope, query: z.infer<typeof restDecisionsQuery>): Promise<Page<RestDecision>> {
  const contains = query.q ? { contains: query.q, mode: "insensitive" as const } : null;
  const rows = await prisma.decision.findMany({
    where: {
      workspaceId: scope.workspaceId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.updatedSince ? { updatedAt: { gte: new Date(query.updatedSince) } } : {}),
      ...(contains ? { OR: [{ question: contains }, { outcome: contains }, { rationale: contains }] } : {}),
      ...ofTeam(query.team),
      ...keyset(query.cursor),
    },
    select: decisionSelect,
    orderBy: { id: "desc" },
    take: query.limit + 1,
  });
  return toPage(rows, query.limit, (row) => decisionView(scope, row));
}

const refSelect = { id: true, number: true, question: true, status: true, deletedAt: true } as const;
type RefRow = { id: string; number: number | null; question: string; status: RestDecision["status"]; deletedAt: Date | null };
const refView = (scope: Scope, row: RefRow) => ({ id: row.id, number: row.number, question: row.question, status: row.status, url: link(scope, `decisions/${row.id}`) });

type SourceRow = { sourceDiscussionId: string | null; sourceDiscussionTitle: string; sourcePageId: string | null; sourceConversationId: string | null };

// Where the decision came from: a page or a conversation is named only when this token may read it.
async function decisionSource(scope: Scope, row: SourceRow): Promise<z.infer<typeof restDecisionDetail>["source"]> {
  if (row.sourcePageId) {
    const page = await prisma.page.findFirst({ where: { AND: [{ id: row.sourcePageId }, pagesFor(scope)] }, select: { id: true, title: true } });
    return page
      ? { kind: "page", title: pageTitleOrUntitled(page.title), id: page.id, url: link(scope, `pages/${page.id}`) }
      : { kind: "page", title: "A private page", id: null, url: null };
  }
  if (row.sourceConversationId) {
    const visible = scope.actor.kind === "person"
      ? await canReadConversation(prismaTx, scope.actor.userId, row.sourceConversationId)
      : Boolean(await prisma.conversation.findFirst({ where: { id: row.sourceConversationId, workspaceId: scope.workspaceId, kind: "PUBLIC_CHANNEL" }, select: { id: true } }));
    return visible
      ? { kind: "conversation", title: row.sourceDiscussionTitle, id: row.sourceConversationId, url: null }
      : { kind: "conversation", title: "A private conversation", id: null, url: null };
  }
  // A source page that was deleted leaves its title behind; only a discussion's is open to everyone.
  return row.sourceDiscussionId
    ? { kind: "discussion", title: row.sourceDiscussionTitle, id: row.sourceDiscussionId, url: link(scope, `discussions/${row.sourceDiscussionId}`) }
    : null;
}

export async function getDecision(scope: Scope, decisionId: string): Promise<z.infer<typeof restDecisionDetail>> {
  const row = await prisma.decision.findFirst({
    where: { id: decisionId, workspaceId: scope.workspaceId, deletedAt: null },
    select: {
      ...decisionSelect,
      alternatives: true, followUp: true, templateFields: true, confidence: true, reversibility: true, revisitAt: true, deliveredAt: true,
      sourceDiscussionId: true, sourceDiscussionTitle: true, sourcePageId: true, sourceConversationId: true,
      reviews: { where: { state: { not: "WITHDRAWN" } }, orderBy: { createdAt: "asc" }, select: { reviewerId: true, reviewerLabel: true, state: true, note: true, respondedAt: true } },
      dissents: { where: { withdrawnAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, authorId: true, authorLabel: true, body: true, createdAt: true, updatedAt: true } },
      linksFrom: { orderBy: { createdAt: "asc" }, select: { type: true, to: { select: refSelect } } },
      linksTo: { orderBy: { createdAt: "asc" }, select: { type: true, from: { select: refSelect } } },
      predecessorLink: { select: { previousDecision: { select: refSelect } } },
      replacementLink: { select: { reason: true, createdAt: true, replacementDecision: { select: refSelect } } },
    },
  });
  if (!row) throw notFound("Decision");
  const base = decisionView(scope, row);
  const reviews = row.reviews.flatMap(({ state, ...review }) => (state === "WITHDRAWN" ? [] : [{
    reviewer: { id: review.reviewerId, name: review.reviewerLabel }, state, note: review.note, respondedAt: isoOrNull(review.respondedAt),
  }]));
  const deciders = new Map<string, { id: string | null; name: string }>();
  for (const decider of [...(base.owner ? [base.owner] : []), ...reviews.map((review) => review.reviewer)]) deciders.set(decider.id ?? decider.name, decider);
  const previous = row.predecessorLink?.previousDecision;
  const next = row.replacementLink;
  return {
    ...base,
    alternatives: row.alternatives, followUp: row.followUp, fields: readTemplateFields(row.templateFields),
    confidence: row.confidence, reversibility: row.reversibility, revisitOn: day(row.revisitAt), deliveredAt: isoOrNull(row.deliveredAt),
    deciders: [...deciders.values()],
    reviews,
    dissent: row.dissents.map((note) => ({ id: note.id, author: { id: note.authorId, name: note.authorLabel }, body: note.body, createdAt: iso(note.createdAt), updatedAt: iso(note.updatedAt) })),
    links: [
      ...row.linksFrom.filter((entry) => !entry.to.deletedAt).map((entry) => ({ type: entry.type, decision: refView(scope, entry.to) })),
      ...row.linksTo.filter((entry) => !entry.from.deletedAt).map((entry) => ({ type: entry.type === "DEPENDS_ON" ? "NEEDED_BY" as const : entry.type, decision: refView(scope, entry.from) })),
    ],
    replaces: previous && !previous.deletedAt ? refView(scope, previous) : null,
    replacedBy: next && !next.replacementDecision.deletedAt ? { decision: refView(scope, next.replacementDecision), reason: next.reason, at: iso(next.createdAt) } : null,
    source: await decisionSource(scope, row),
  };
}

// ---------------------------------------------------------------------------
// Discussions and replies
// ---------------------------------------------------------------------------

const discussionSelect = {
  id: true, workspaceId: true, title: true, body: true, createdVia: true, createdAt: true, updatedAt: true,
  author: { select: personSelect }, _count: { select: { comments: true } },
} as const satisfies Prisma.DiscussionSelect;
type DiscussionRow = Prisma.DiscussionGetPayload<{ select: typeof discussionSelect }>;

const discussionView = (scope: Scope, row: DiscussionRow): z.infer<typeof restDiscussion> => ({
  id: row.id, workspaceId: row.workspaceId, title: row.title, body: row.body, author: person(row.author, { via: row.createdVia }),
  replyCount: row._count.comments, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), url: link(scope, `discussions/${row.id}`),
});

const replySelect = { id: true, discussionId: true, parentCommentId: true, body: true, createdVia: true, createdAt: true, author: { select: personSelect } } as const satisfies Prisma.CommentSelect;
type ReplyRow = Prisma.CommentGetPayload<{ select: typeof replySelect }>;
const replyView = (row: ReplyRow) => ({
  id: row.id, discussionId: row.discussionId, parentId: row.parentCommentId, body: row.body, author: person(row.author, { via: row.createdVia }), createdAt: iso(row.createdAt),
});

export async function listDiscussions(scope: Scope, query: ListQuery): Promise<Page<z.infer<typeof restDiscussion>>> {
  const rows = await prisma.discussion.findMany({
    where: { workspaceId: scope.workspaceId, ...keyset(query.cursor) }, select: discussionSelect, orderBy: { id: "desc" }, take: query.limit + 1,
  });
  return toPage(rows, query.limit, (row) => discussionView(scope, row));
}

export async function getDiscussion(scope: Scope, discussionId: string, query: ListQuery): Promise<z.infer<typeof restDiscussionDetail>> {
  const [row, replies] = await Promise.all([
    prisma.discussion.findFirst({ where: { id: discussionId, workspaceId: scope.workspaceId }, select: discussionSelect }),
    prisma.comment.findMany({
      where: { discussionId, workspaceId: scope.workspaceId, ...keyset(query.cursor, "asc") }, select: replySelect, orderBy: { id: "asc" }, take: query.limit + 1,
    }),
  ]);
  if (!row) throw notFound("Discussion");
  return { ...discussionView(scope, row), replies: toPage(replies, query.limit, replyView) };
}

export async function getReply(scope: Scope, commentId: string) {
  const row = await prisma.comment.findFirst({ where: { id: commentId, workspaceId: scope.workspaceId }, select: replySelect });
  if (!row) throw notFound("Reply");
  return replyView(row);
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

// The pages this token reads: the person's own (readablePageWhere), or the
// ones every full member can.
export function pagesFor({ actor, workspaceId }: Pick<Scope, "actor" | "workspaceId">): Prisma.PageWhereInput {
  if (actor.kind === "person") return { AND: [{ workspaceId }, readablePageWhere(actor.userId)] };
  return {
    workspaceId, isTemplate: false, archivedAt: null, access: { not: "PRIVATE" },
    OR: [{ databaseId: null }, { database: { access: { not: "PRIVATE" }, archivedAt: null } }],
  };
}

const pageSelect = { id: true, workspaceId: true, kind: true, title: true, parentId: true, databaseId: true, updatedAt: true, lastEditedAt: true } as const satisfies Prisma.PageSelect;
type PageRow = Prisma.PageGetPayload<{ select: typeof pageSelect }>;

async function pageViews(scope: Scope, rows: readonly PageRow[]): Promise<Array<z.infer<typeof restPage>>> {
  // A parent the token can't read isn't named, not even by its id.
  const parentIds = [...new Set(rows.flatMap((row) => row.parentId ?? []))];
  const parents = new Set(parentIds.length ? (await prisma.page.findMany({ where: { AND: [{ id: { in: parentIds } }, pagesFor(scope)] }, select: { id: true } })).map((row) => row.id) : []);
  return rows.map((row) => ({
    id: row.id, workspaceId: row.workspaceId, kind: row.kind === "DATABASE" ? "database" : "page", title: pageTitleOrUntitled(row.title),
    parentId: row.parentId && parents.has(row.parentId) ? row.parentId : null, databaseId: row.databaseId,
    updatedAt: iso(row.lastEditedAt ?? row.updatedAt), url: link(scope, `pages/${row.id}`),
  }));
}

export async function listPages(scope: Scope, query: ListQuery): Promise<Page<z.infer<typeof restPage>>> {
  const rows = await prisma.page.findMany({ where: { AND: [pagesFor(scope), keyset(query.cursor)] }, select: pageSelect, orderBy: { id: "desc" }, take: query.limit + 1 });
  const page = toPage(rows, query.limit, (row) => row);
  return { data: await pageViews(scope, page.data), nextCursor: page.nextCursor };
}

export async function getPage(scope: Scope, pageId: string): Promise<z.infer<typeof restPage>> {
  const row = await prisma.page.findFirst({ where: { AND: [{ id: pageId }, pagesFor(scope)] }, select: pageSelect });
  if (!row) throw notFound("Page");
  const [view] = await pageViews(scope, [row]);
  return { ...view!, markdown: await pageBodyMarkdown(row, pagesFor(scope), scope.origin) };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const taskSelect = {
  id: true, workspaceId: true, number: true, title: true, status: true, priority: true, dueOn: true, createdAt: true, updatedAt: true,
  assignee: { select: personSelect }, team: teamSelect, decision: { select: { id: true, deletedAt: true } }, workspace: { select: { taskPrefix: true } },
} as const satisfies Prisma.TaskSelect;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

function taskView(scope: Scope, row: TaskRow): z.infer<typeof restTask> {
  const key = formatKey(row.workspace.taskPrefix ?? "TASK", row.number);
  return {
    id: row.id, key, workspaceId: row.workspaceId, title: row.title, status: row.status, priority: row.priority,
    assignee: row.assignee ? person(row.assignee) : null, team: row.team, decisionId: row.decision && !row.decision.deletedAt ? row.decision.id : null,
    dueOn: day(row.dueOn), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), url: link(scope, `tasks/${encodeURIComponent(key)}`),
  };
}

export async function listTasks(scope: Scope, query: z.infer<typeof restTasksQuery>): Promise<Page<z.infer<typeof restTask>>> {
  const rows = await prisma.task.findMany({
    where: {
      workspaceId: scope.workspaceId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.decision ? { decision: { id: query.decision, deletedAt: null } } : {}),
      ...ofTeam(query.team),
      ...keyset(query.cursor),
    },
    select: taskSelect,
    orderBy: { id: "desc" },
    take: query.limit + 1,
  });
  return toPage(rows, query.limit, (row) => taskView(scope, row));
}

export async function getTask(scope: Scope, taskId: string): Promise<z.infer<typeof restTaskDetail>> {
  const row = await prisma.task.findFirst({
    where: { id: taskId, workspaceId: scope.workspaceId },
    select: { ...taskSelect, description: true, estimate: true, completedAt: true, createdById: true, createdByLabel: true, project: { select: { id: true, name: true } } },
  });
  if (!row) throw notFound("Task");
  return {
    ...taskView(scope, row), description: row.description, estimate: row.estimate, project: row.project,
    createdBy: { id: row.createdById, name: row.createdByLabel }, completedAt: isoOrNull(row.completedAt),
  };
}
