import { createHash } from "node:crypto";

import type {
  ConvertActionItemsInput,
  ConvertActionItemsResult,
  CreateFromFollowUpsInput,
  CreateTaskResult,
  DecisionSummary,
  DeliveryChip,
  DeliveryLinkItem,
  DeliveryView,
  FollowUpCandidate,
  MemberRef,
  TaskListItem,
} from "@repo/validators/task";
import { TASK_QUOTE_MAX, TASK_TITLE_MAX } from "@repo/validators/task";

import { Prisma } from "../../app/generated/prisma/client";
import { followUpLines, normalizeLine } from "../../lib/work/followups";
import { formatKey } from "../../lib/work/keys";
import { positionBetween } from "../../lib/pages/order";
import { OPEN_STATUSES, isOpen, priorityRank, statusRank } from "../../lib/work/statuses";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { derivePage } from "../pages/derive";
import { setBlockAttrs } from "../pages/doc-edit";
import { editPageDoc } from "../pages/doc-store";
import { PAGE_IN_TRASH, requirePage } from "../pages/page.access";
import { activityActor, actorLabel, actorRuleId, actorUserId, type WorkActor } from "../work/actor";
import { deliveryCounts, emptyCounts, recomputeDelivery } from "../work/delivery";
import { recordWorkEvent } from "../work/events";
import { nextTaskNumber } from "../work/numbering";
import { applyTaskChanges, TASK_WRITE_SELECT } from "../work/task-write";
import { isManager, requireWorkMember } from "../work/work.access";
import { activityActorLabel, recordActivity } from "./activity.service";
import { requireConversation } from "./conversation.access";
import { notificationService } from "./notification.service";
import { emitOwnerTasks } from "./page-task.service";

// Decision delivery (work FRD, FR-17 to FR-28; TDD, Tasks and delivery):
// the tasks that serve a decision and where they came from. A decision's
// follow-up lines, an H4 action item, a message or a comment become tasks;
// a decision record shows its Delivery (progress, counts, tasks, projects,
// pull requests); lists show one chip per decision from one grouped count;
// a replaced decision's open tasks move to its replacement. Every read and
// write checks workspace membership first (NFR-7), so ids from other
// workspaces answer NOT_FOUND. Task fields change only through
// applyTaskChanges (history, work events, delivery); new tasks are inserted
// here with the same history, activity and work events row 2's create
// writes.

type Tx = Prisma.TransactionClient;
// The client or a transaction (the client satisfies the transaction type).
type Db = Tx;

const DECISION_NOT_FOUND = "Decision not found.";
const TASK_LIST_MAX = 200;
const LINK_LIST_MAX = 50;
const DISMISSED_MAX = 200;
const REPLACED = "This decision was replaced. Add tasks to its replacement instead.";
const MOVE_REFUSED = "Only the decision's owner or a workspace owner or admin can move its tasks.";
const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

const sha1 = (value: string) => createHash("sha1").update(value).digest("hex");
export const followUpKey = (decisionId: string, line: string) => `fu:${decisionId}:${sha1(normalizeLine(line))}`;
export const actionItemKey = (pageId: string, blockId: string) => `ai:${pageId}:${blockId}`;
export const dismissKey = (decisionId: string) => `followups:${decisionId}`;
const dayDate = (day: string | null | undefined) => (day ? new Date(`${day}T00:00:00.000Z`) : null);
const cut = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max).trimEnd() : clean;
};

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// A transaction that a concurrent duplicate (the same idempotency key
// committed first) can lose: it runs once more and then finds the winner's
// rows (NFR-11).
async function idempotent<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return run();
  }
}

// A member acting for themselves, named as the activity log names them.
export async function memberActor(userId: string): Promise<WorkActor> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  return { kind: "member", userId, label: user ? activityActorLabel(user) : "A member" };
}

async function requireDecision(db: Db, workspaceId: string, decisionId: string) {
  const decision = await db.decision.findFirst({
    where: { id: decisionId, workspaceId, deletedAt: null },
    select: {
      id: true, workspaceId: true, number: true, question: true, status: true, deliveredAt: true, ownerId: true, createdById: true,
      type: true, followUp: true, rationale: true, alternatives: true, templateFields: true,
      replacementLink: { select: { replacementDecision: { select: { id: true, number: true, question: true, deletedAt: true } } } },
    },
  });
  if (!decision) throw new AppError("NOT_FOUND", DECISION_NOT_FOUND);
  return decision;
}

type LoadedDecision = Awaited<ReturnType<typeof requireDecision>>;

function replacementOf(decision: LoadedDecision) {
  const replacement = decision.replacementLink?.replacementDecision;
  return replacement && !replacement.deletedAt ? { id: replacement.id, number: replacement.number, question: replacement.question } : null;
}

function summaryOf(decision: LoadedDecision): DecisionSummary {
  return { id: decision.id, number: decision.number, question: decision.question, status: decision.status, deliveredAt: decision.deliveredAt, replacement: replacementOf(decision) };
}

// ---------------------------------------------------------------------------
// Inserting a task
// ---------------------------------------------------------------------------

export type TaskSourceData = {
  kind: "FOLLOW_UP" | "ACTION_ITEM" | "MESSAGE" | "COMMENT";
  quote: string | null;
  pageId?: string | null;
  blockId?: string | null;
  messageId?: string | null;
  conversationId?: string | null;
  commentId?: string | null;
};

type NewTask = {
  workspaceId: string;
  title: string;
  assigneeId: string | null;
  dueOn: Date | null;
  decisionId: string | null;
  projectId: string | null;
  cycleId: string | null;
  source: TaskSourceData;
  idempotencyKey: string;
};

type Inserted = CreateTaskResult & { created: boolean; assigneeId: string | null };

// One task in the caller's transaction (work TDD, Tasks and delivery): the
// next number and the first prefix, a position at the end of Todo, the
// "created" history line, TASK_CREATED activity (whose notice refreshes the
// decision's Delivery and chips) and work event, and delivery recomputed
// (a new open task clears Delivered). An existing task with the same
// idempotency key is returned instead, unchanged.
async function insertTask(tx: Tx, input: NewTask, actor: WorkActor, now: Date): Promise<Inserted> {
  const existing = await tx.task.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: { id: true, number: true, workspaceId: true, assigneeId: true, workspace: { select: { taskPrefix: true } } },
  });
  if (existing) {
    if (existing.workspaceId !== input.workspaceId) throw new AppError("CONFLICT", "That task already exists elsewhere.");
    return { id: existing.id, number: existing.number, key: formatKey(existing.workspace.taskPrefix ?? "TASK", existing.number), created: false, assigneeId: existing.assigneeId };
  }
  const { number, prefix } = await nextTaskNumber(tx, input.workspaceId);
  const last = await tx.task.findFirst({ where: { workspaceId: input.workspaceId, status: "TODO" }, orderBy: { position: "desc" }, select: { position: true } });
  const label = actorLabel(actor);
  const task = await tx.task.create({
    data: {
      workspaceId: input.workspaceId,
      number,
      title: input.title,
      status: "TODO",
      position: positionBetween(last?.position ?? null, null),
      assigneeId: input.assigneeId,
      createdById: actorUserId(actor),
      createdByLabel: label,
      createdByRuleId: actorRuleId(actor),
      dueOn: input.dueOn,
      decisionId: input.decisionId,
      projectId: input.projectId,
      cycleId: input.cycleId,
      addedToCycleAt: input.cycleId ? now : null,
      sourceKind: input.source.kind,
      sourceQuote: input.source.quote ? input.source.quote.slice(0, TASK_QUOTE_MAX) : null,
      sourcePageId: input.source.pageId ?? null,
      sourcePageBlockId: input.source.blockId ?? null,
      sourceMessageId: input.source.messageId ?? null,
      sourceConversationId: input.source.conversationId ?? null,
      sourceCommentId: input.source.commentId ?? null,
      idempotencyKey: input.idempotencyKey,
    },
    select: { id: true, number: true, title: true },
  });
  const key = formatKey(prefix, number);
  await tx.taskEvent.create({
    data: {
      workspaceId: input.workspaceId, taskId: task.id, actorId: actorUserId(actor), actorLabel: label, ruleId: actorRuleId(actor),
      field: "created", fromValue: Prisma.JsonNull, toValue: { title: task.title, source: input.source.kind }, createdAt: now,
    },
  });
  await recordActivity(tx, {
    workspaceId: input.workspaceId, ...activityActor(actor), kind: "TASK_CREATED", subjectType: "TASK", subjectId: task.id,
    summary: { key, title: task.title, ...(input.decisionId ? { decisionId: input.decisionId } : {}) },
  });
  await recordWorkEvent(tx, { workspaceId: input.workspaceId, kind: "TASK_CREATED", taskIds: [task.id], decisionId: input.decisionId, actor });
  if (input.decisionId) await recomputeDelivery(tx, input.decisionId, actor);
  return { id: task.id, number, key, created: true, assigneeId: input.assigneeId };
}

// After commit: each new assignee's own lists, and their assignment
// notification when someone else assigned them (FR-10; row 2's planner
// decides the rest).
async function announceCreated(workspaceId: string, tasks: Inserted[], actor: WorkActor) {
  const fresh = tasks.filter((task) => task.created);
  const by = actor.kind === "member" ? { by: actor.userId } : {};
  for (const userId of new Set(fresh.flatMap((task) => (task.assigneeId ? [task.assigneeId] : [])))) emitLive({ k: "tasks.mine", u: userId, ...by });
  for (const task of fresh) {
    if (!task.assigneeId || task.assigneeId === actorUserId(actor)) continue;
    await notificationService.enqueueWorkEvent({
      kind: "task_assigned", actorUserId: actorUserId(actor), actorLabel: actorLabel(actor), workspaceId, taskId: task.id, assigneeId: task.assigneeId,
    });
  }
}

async function checkPlacement(tx: Tx, workspaceId: string, projectId: string | null, cycleId: string | null) {
  const [project, cycle] = await Promise.all([
    projectId ? tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } }) : null,
    cycleId ? tx.cycle.findFirst({ where: { id: cycleId, workspaceId }, select: { id: true, completedAt: true } }) : null,
  ]);
  if (projectId && !project) throw new AppError("BAD_REQUEST", "Choose a project of this workspace.");
  if (cycleId && (!cycle || cycle.completedAt)) throw new AppError("BAD_REQUEST", "Choose the current or an upcoming cycle.");
}

async function memberIds(db: Db, workspaceId: string, userIds: readonly (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Set();
  const rows = await db.workspaceMember.findMany({ where: { workspaceId, userId: { in: ids } }, select: { userId: true } });
  return new Set(rows.map((row) => row.userId));
}

// ---------------------------------------------------------------------------
// Reading tasks as list rows
// ---------------------------------------------------------------------------

const LIST_SELECT = {
  id: true, workspaceId: true, number: true, title: true, status: true, priority: true, estimate: true, position: true,
  assigneeId: true, dueOn: true, createdAt: true, updatedAt: true,
  assignee: { select: { id: true, name: true, username: true, avatarKey: true } },
  decision: { select: { id: true, number: true, question: true, status: true } },
  project: { select: { id: true, name: true, icon: true } },
  cycle: { select: { id: true, number: true } },
  githubLinks: { where: { kind: "PULL_REQUEST" as const }, select: { state: true, reviewRequested: true } },
} as const satisfies Prisma.TaskSelect;

type ListRow = Prisma.TaskGetPayload<{ select: typeof LIST_SELECT }>;

// The most advanced pull request state, for the row icon (F2.2).
const PR_ORDER = ["MERGED", "OPEN", "DRAFT", "CLOSED", "UNKNOWN"] as const;
function pullRequestOf(links: ListRow["githubLinks"]): TaskListItem["pullRequest"] {
  if (!links.length) return null;
  const best = [...links].sort((a, b) => PR_ORDER.indexOf(a.state) - PR_ORDER.indexOf(b.state))[0]!;
  return { state: best.state, reviewRequested: links.some((link) => link.state === "OPEN" && link.reviewRequested) };
}

function toListItem(row: ListRow, prefix: string | null, members: ReadonlySet<string>): TaskListItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    key: formatKey(prefix ?? "TASK", row.number),
    number: row.number,
    title: row.title,
    status: row.status,
    priority: row.priority,
    estimate: row.estimate,
    position: row.position,
    assignee: row.assignee
      ? { id: row.assignee.id, label: activityActorLabel(row.assignee), avatarKey: row.assignee.avatarKey, member: members.has(row.assignee.id) }
      : null,
    dueOn: row.dueOn,
    decision: row.decision,
    project: row.project,
    cycle: row.cycle,
    pullRequest: pullRequestOf(row.githubLinks),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// Open first, then by status (board order), then by position (FR-21).
export function deliveryOrder(a: Pick<TaskListItem, "status" | "position" | "priority">, b: Pick<TaskListItem, "status" | "position" | "priority">): number {
  const open = Number(isOpen(b.status)) - Number(isOpen(a.status));
  if (open) return open;
  const status = statusRank(a.status) - statusRank(b.status);
  if (status) return status;
  return a.position < b.position ? -1 : a.position > b.position ? 1 : priorityRank(a.priority) - priorityRank(b.priority);
}

// ---------------------------------------------------------------------------
// Follow-up suggestion
// ---------------------------------------------------------------------------

// Follow-up lines not yet turned into a task of this decision (FR-18).
async function candidatesOf(db: Db, decision: LoadedDecision): Promise<FollowUpCandidate[]> {
  const lines = followUpLines(decision);
  if (!lines.length) return [];
  const existing = await db.task.findMany({ where: { decisionId: decision.id, sourceKind: "FOLLOW_UP" }, select: { sourceQuote: true } });
  const taken = new Set(existing.map((task) => normalizeLine(task.sourceQuote ?? "")));
  return lines.map((line) => ({ line, normalized: normalizeLine(line) })).filter((candidate) => !taken.has(candidate.normalized));
}

// FR-20: the banner shows to the member who finalized the decision and to
// its owner, while it has follow-up candidates and no task, until they
// choose "Not now".
async function showsBanner(db: Db, userId: string, decision: LoadedDecision, total: number, candidates: number): Promise<boolean> {
  if (decision.status !== "DECIDED" || total > 0 || candidates === 0) return false;
  const [finalizer, preference] = await Promise.all([
    decision.ownerId === userId ? null : db.decisionRevision.findFirst({ where: { decisionId: decision.id, action: "FINALIZE" }, orderBy: { version: "desc" }, select: { actorUserId: true } }),
    db.userPreference.findUnique({ where: { userId }, select: { dismissedKeys: true } }),
  ]);
  if (decision.ownerId !== userId && finalizer?.actorUserId !== userId) return false;
  return !(preference?.dismissedKeys ?? []).includes(dismissKey(decision.id));
}

// ---------------------------------------------------------------------------
// Tasks from messages and comments (FR-28)
// ---------------------------------------------------------------------------

// The source of a task made from a message or a comment: the member must be
// able to read it now (H3 conversation access, discussion read); the quote is
// its text up to 300 characters. Row 2's taskService.create stores what this
// returns.
export async function resolveTaskSource(db: Db, userId: string, workspaceId: string, source: { kind: "MESSAGE" | "COMMENT"; id: string }): Promise<TaskSourceData> {
  if (source.kind === "MESSAGE") {
    const message = await db.message.findFirst({ where: { id: source.id, workspaceId, deletedAt: null }, select: { id: true, body: true, conversationId: true } });
    if (!message) throw new AppError("NOT_FOUND", "Message not found.");
    await requireConversation(db, userId, message.conversationId, "read", { workspaceId }).catch((error: unknown) => {
      if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", "Message not found.");
      throw error;
    });
    return { kind: "MESSAGE", quote: cut(message.body, TASK_QUOTE_MAX) || null, messageId: message.id, conversationId: message.conversationId };
  }
  const comment = await db.comment.findFirst({ where: { id: source.id, workspaceId }, select: { id: true, body: true, discussionId: true } });
  if (!comment) throw new AppError("NOT_FOUND", "Comment not found.");
  return { kind: "COMMENT", quote: cut(comment.body, TASK_QUOTE_MAX) || null, commentId: comment.id };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export const deliveryService = {
  // A decision's Delivery section (FR-21, FR-25, FR-60): progress and counts
  // per status, the tasks serving it (open first), the projects that list it
  // and the pull requests linked to those tasks or to the decision.
  async forDecision(userId: string, input: { workspaceId: string; decisionId: string }): Promise<DeliveryView> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    const decision = await requireDecision(prisma, input.workspaceId, input.decisionId);
    const [counts, rows, projectLinks, workspace, candidates] = await Promise.all([
      deliveryCounts(prisma, [decision.id]),
      prisma.task.findMany({
        where: { decisionId: decision.id, workspaceId: input.workspaceId },
        // Board order (open statuses first), so the cap keeps what matters.
        orderBy: [{ status: "asc" }, { position: "asc" }],
        take: TASK_LIST_MAX,
        select: LIST_SELECT,
      }),
      prisma.projectDecision.findMany({
        where: { decisionId: decision.id, workspaceId: input.workspaceId },
        select: { project: { select: { id: true, name: true, icon: true, status: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.workspace.findUnique({ where: { id: input.workspaceId }, select: { taskPrefix: true } }),
      candidatesOf(prisma, decision),
    ]);
    const summaryCounts = counts.get(decision.id) ?? emptyCounts();
    const taskIds = rows.map((row) => row.id);
    const projectIds = projectLinks.map((link) => link.project.id);
    const [members, projectCounts, links] = await Promise.all([
      memberIds(prisma, input.workspaceId, rows.map((row) => row.assigneeId)),
      projectIds.length ? prisma.task.groupBy({ by: ["projectId", "status"], where: { projectId: { in: projectIds } }, _count: { _all: true } }) : [],
      prisma.gitHubLink.findMany({
        where: { workspaceId: input.workspaceId, OR: [{ decisionId: decision.id }, ...(taskIds.length ? [{ taskId: { in: taskIds } }] : [])] },
        orderBy: { updatedAt: "desc" },
        take: LINK_LIST_MAX,
        select: {
          id: true, kind: true, repoFullName: true, number: true, sha: true, title: true, url: true, state: true, reviewRequested: true,
          authorLogin: true, authorGitHubId: true, task: { select: { number: true } },
        },
      }),
    ]);
    const prefix = workspace?.taskPrefix ?? null;
    const tasks = rows.map((row) => toListItem(row, prefix, members)).sort(deliveryOrder);

    // Pull request authors who signed in with GitHub and are members (FR-55).
    const githubIds = [...new Set(links.flatMap((link) => (link.authorGitHubId ? [link.authorGitHubId.toString()] : [])))];
    const accounts = githubIds.length
      ? await prisma.oAuthAccount.findMany({
        where: { provider: "GITHUB", providerUserId: { in: githubIds }, user: { memberships: { some: { workspaceId: input.workspaceId } } } },
        select: { providerUserId: true, user: { select: { id: true, name: true, username: true, avatarKey: true } } },
      })
      : [];
    const authorById = new Map(accounts.map((account) => [account.providerUserId, account.user]));
    const linkItems: DeliveryLinkItem[] = links.map((link) => {
      const user = link.authorGitHubId ? authorById.get(link.authorGitHubId.toString()) : undefined;
      const member: MemberRef | null = user ? { id: user.id, label: activityActorLabel(user), avatarKey: user.avatarKey, member: true } : null;
      return {
        id: link.id, kind: link.kind, repoFullName: link.repoFullName, number: link.number, sha: link.sha, title: link.title, url: link.url,
        state: link.state, reviewRequested: link.reviewRequested, author: { login: link.authorLogin, member },
        taskKey: link.task ? formatKey(prefix ?? "TASK", link.task.number) : null,
      };
    });

    const perProject = new Map(projectIds.map((id) => [id, { total: 0, done: 0 }]));
    for (const group of projectCounts) {
      const entry = group.projectId ? perProject.get(group.projectId) : undefined;
      if (!entry) continue;
      entry.total += group._count._all;
      if (group.status === "DONE") entry.done += group._count._all;
    }

    const openOnReplaced = decision.status === "SUPERSEDED" ? OPEN_STATUSES.reduce((sum, status) => sum + summaryCounts.byStatus[status], 0) : 0;
    const replacement = replacementOf(decision);
    return {
      decision: summaryOf(decision),
      summary: { ...summaryCounts, delivered: Boolean(decision.deliveredAt), deliveredAt: decision.deliveredAt },
      tasks,
      projects: projectLinks.map(({ project }) => ({ ...project, ...(perProject.get(project.id) ?? { total: 0, done: 0 }) })),
      links: linkItems,
      openOnReplaced,
      viewer: {
        canMoveToReplacement: openOnReplaced > 0 && Boolean(replacement) && (decision.ownerId === userId || isManager(role)),
        showFollowUpBanner: await showsBanner(prisma, userId, decision, summaryCounts.total, candidates.length),
      },
    };
  },

  // Chips for a page of decisions (FR-22): one grouped count, and only
  // decisions of this workspace answer.
  async chips(userId: string, input: { workspaceId: string; decisionIds: string[] }): Promise<DeliveryChip[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const ids = [...new Set(input.decisionIds)];
    if (!ids.length) return [];
    const [decisions, counts] = await Promise.all([
      prisma.decision.findMany({ where: { id: { in: ids }, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true, deliveredAt: true } }),
      deliveryCounts(prisma, ids),
    ]);
    return decisions.map((decision) => {
      const entry = counts.get(decision.id) ?? emptyCounts();
      return { decisionId: decision.id, total: entry.total, done: entry.done, canceled: entry.canceled, delivered: Boolean(decision.deliveredAt) };
    });
  },

  async followUpCandidates(userId: string, input: { workspaceId: string; decisionId: string }): Promise<FollowUpCandidate[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const decision = await requireDecision(prisma, input.workspaceId, input.decisionId);
    return candidatesOf(prisma, decision);
  },

  // Tasks from a decision's follow-up lines (FR-19), idempotent per line
  // (idempotencyKey "fu:<decisionId>:<sha1(normalized line)>"), in one
  // transaction. Members call it through delivery.createFromFollowUps; a
  // rule's "create tasks from its follow-ups" action calls it with every
  // candidate, unassigned (FR-65). A line already turned into a task returns
  // that task; a line that is not among the decision's follow-ups any more
  // is refused.
  async createFromFollowUps(actor: WorkActor, input: CreateFromFollowUpsInput): Promise<CreateTaskResult[]> {
    if (actor.kind === "member") await requireWorkMember(prisma, actor.userId, input.workspaceId);
    const now = new Date();
    const results = await idempotent(() => prisma.$transaction(async (tx) => {
      const decision = await requireDecision(tx, input.workspaceId, input.decisionId);
      if (decision.status === "SUPERSEDED") throw new AppError("CONFLICT", REPLACED);
      const lines = new Set(followUpLines(decision).map(normalizeLine));
      const seen = new Set<string>();
      const drafts = input.drafts.filter((draft) => {
        const key = normalizeLine(draft.line);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const missing = drafts.find((draft) => !lines.has(normalizeLine(draft.line)));
      if (missing) throw new AppError("BAD_REQUEST", `"${cut(missing.line, 60)}" isn't in the decision's follow-ups any more. Refresh and try again.`);
      const members = await memberIds(tx, input.workspaceId, drafts.map((draft) => draft.assigneeId));
      if (drafts.some((draft) => draft.assigneeId && !members.has(draft.assigneeId))) throw new AppError("BAD_REQUEST", "The assignee must be a member of this workspace.");
      await checkPlacement(tx, input.workspaceId, input.projectId, input.cycleId);
      const inserted: Inserted[] = [];
      for (const draft of drafts) {
        inserted.push(await insertTask(tx, {
          workspaceId: input.workspaceId,
          title: cut(draft.title, TASK_TITLE_MAX),
          assigneeId: draft.assigneeId,
          dueOn: dayDate(draft.dueOn),
          decisionId: decision.id,
          projectId: input.projectId,
          cycleId: input.cycleId,
          source: { kind: "FOLLOW_UP", quote: cut(draft.line, TASK_QUOTE_MAX) },
          idempotencyKey: followUpKey(decision.id, draft.line),
        }, actor, now));
      }
      return inserted;
    }, TX_OPTIONS));
    await announceCreated(input.workspaceId, results, actor);
    return results.map(({ id, key, number }) => ({ id, key, number }));
  },

  // "Not now" on the suggestion (FR-20): per person and decision; the latest
  // 200 dismissals are kept.
  async dismissSuggestion(userId: string, input: { workspaceId: string; decisionId: string }): Promise<{ ok: true }> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    await requireDecision(prisma, input.workspaceId, input.decisionId);
    const key = dismissKey(input.decisionId);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "userId" FROM "UserPreference" WHERE "userId" = ${userId} FOR UPDATE`;
      const current = await tx.userPreference.findUnique({ where: { userId }, select: { dismissedKeys: true } });
      const keys = [...(current?.dismissedKeys ?? []).filter((value) => value !== key), key].slice(-DISMISSED_MAX);
      await tx.userPreference.upsert({ where: { userId }, create: { userId, dismissedKeys: keys }, update: { dismissedKeys: keys } });
    });
    // The member's other tabs drop the banner (personal: nobody else's view changes).
    emitLive({ k: "task.changed", u: userId, x: input.decisionId, s: "p", by: userId });
    return { ok: true };
  },

  // A replaced decision's open tasks now serve its replacement (FR-25):
  // the decision's owner or a manager; history per task; delivery of both
  // decisions recomputes (applyTaskChanges); closed tasks stay.
  async moveToReplacement(userId: string, input: { workspaceId: string; decisionId: string }): Promise<{ moved: number }> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    const actor = await memberActor(userId);
    return prisma.$transaction(async (tx) => {
      const decision = await requireDecision(tx, input.workspaceId, input.decisionId);
      if (decision.ownerId !== userId && !isManager(role)) throw new AppError("FORBIDDEN", MOVE_REFUSED);
      const replacement = replacementOf(decision);
      if (decision.status !== "SUPERSEDED" || !replacement) throw new AppError("CONFLICT", "Only a replaced decision's tasks can move to its replacement.");
      const tasks = await tx.task.findMany({ where: { decisionId: decision.id, status: { in: [...OPEN_STATUSES] } }, orderBy: { number: "asc" }, select: TASK_WRITE_SELECT });
      for (const task of tasks) await applyTaskChanges(tx, task, { decisionId: replacement.id }, actor);
      return { moved: tasks.length };
    }, TX_OPTIONS);
  },

  // H4 action items to tasks (FR-26): the item's words as title, its owner
  // as assignee (when a member), its due date and "Follow-up for" decision;
  // idempotent per item ("ai:<pageId>:<blockId>"). The page must be readable
  // (managers have no bypass for private pages); the to-do gains the task's
  // id through the document store, so every open copy shows the key chip.
  async convertActionItems(userId: string, input: ConvertActionItemsInput): Promise<ConvertActionItemsResult> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const page = await requirePage(prisma, userId, input.pageId, "read", { workspaceId: input.workspaceId });
    if (page.archivedAt) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
    const actor = await memberActor(userId);
    const now = new Date();

    const outcome = await idempotent(() => prisma.$transaction(async (tx) => {
      const rows = await tx.pageTask.findMany({
        where: { pageId: page.id, ...(input.all ? { checked: false } : { blockId: { in: input.blockIds ?? [] } }) },
        orderBy: { createdAt: "asc" },
        select: { id: true, blockId: true, text: true, assigneeId: true, dueOn: true, checked: true, decisionId: true, taskId: true, task: { select: { id: true, number: true } } },
      });
      const found = new Set(rows.map((row) => row.blockId));
      const skipped = input.all ? [] : (input.blockIds ?? []).filter((blockId) => !found.has(blockId));
      const prefix = (await tx.workspace.findUnique({ where: { id: input.workspaceId }, select: { taskPrefix: true } }))?.taskPrefix ?? null;
      const [members, decisions] = await Promise.all([
        memberIds(tx, input.workspaceId, rows.map((row) => row.assigneeId)),
        tx.decision.findMany({ where: { id: { in: rows.flatMap((row) => (row.decisionId ? [row.decisionId] : [])) }, workspaceId: input.workspaceId, deletedAt: null }, select: { id: true } }),
      ]);
      const liveDecisions = new Set(decisions.map((decision) => decision.id));
      const tasks: (ConvertActionItemsResult["tasks"][number] & { assigneeId: string | null })[] = [];
      const inserted: Inserted[] = [];
      for (const row of rows) {
        if (row.task) {
          tasks.push({ blockId: row.blockId, taskId: row.task.id, key: formatKey(prefix ?? "TASK", row.task.number), created: false, assigneeId: null });
          continue;
        }
        // A done item has nothing left to track.
        if (row.checked) { skipped.push(row.blockId); continue; }
        const title = cut(row.text, TASK_TITLE_MAX) || "Action item";
        const task = await insertTask(tx, {
          workspaceId: input.workspaceId,
          title,
          assigneeId: row.assigneeId && members.has(row.assigneeId) ? row.assigneeId : null,
          dueOn: row.dueOn,
          decisionId: row.decisionId && liveDecisions.has(row.decisionId) ? row.decisionId : null,
          projectId: null,
          cycleId: null,
          source: { kind: "ACTION_ITEM", quote: cut(row.text, TASK_QUOTE_MAX) || null, pageId: page.id, blockId: row.blockId },
          idempotencyKey: actionItemKey(page.id, row.blockId),
        }, actor, now);
        await tx.pageTask.update({ where: { id: row.id }, data: { taskId: task.id } });
        inserted.push(task);
        tasks.push({ blockId: row.blockId, taskId: task.id, key: task.key, created: task.created, assigneeId: task.assigneeId });
      }
      return { tasks, skipped, inserted, owners: rows.map((row) => row.assigneeId) };
    }, TX_OPTIONS));

    // The to-dos show their key chips in every open copy of the page, and
    // the projection and the meeting panel follow (derive tells the page's
    // audience; a private page's notices stay with its creator).
    const fresh = outcome.tasks.filter((task) => task.created);
    if (fresh.length) {
      await editPageDoc(page.id, { userId }, (fragment) => {
        for (const task of fresh) setBlockAttrs(fragment, task.blockId, { taskId: task.taskId });
      });
      await derivePage(page.id, { force: true });
      if (page.access !== "PRIVATE") emitOwnerTasks(input.workspaceId, page.id, outcome.owners);
      else if (page.createdById) emitOwnerTasks(input.workspaceId, page.id, outcome.owners.filter((owner) => owner === page.createdById));
    }
    await announceCreated(input.workspaceId, outcome.inserted, actor);
    return { tasks: outcome.tasks.map(({ blockId, taskId, key, created }) => ({ blockId, taskId, key, created })), skipped: outcome.skipped };
  },
};

