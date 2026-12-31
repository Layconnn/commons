import type { GitHubLinkKindValue, GitHubLinkStateValue, GitHubLinkView } from "@repo/validators/github";

import { Prisma, type PrismaClient } from "../../app/generated/prisma/client";
import { GITHUB_TITLE_MAX } from "@repo/validators/github";
import { MAX_KEYS_PER_ITEM, MAX_LINKS_PER_ITEM } from "../../lib/work/limits";
import { emitLive } from "../live/publish";
import { actorBy, actorLabel, actorRuleId, actorUserId, type WorkActor } from "../work/actor";
import { membersForGitHubIds } from "./authors";

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Prisma.TransactionClient;

// GitHub links (work TDD, Webhook and APIs; FRD FR-51 to FR-54, FR-16,
// NFR-3): one row per pull request, issue or commit on one task or one
// decision. The webhook keeps WEBHOOK links in step with what the item names
// (adds, removes, state), manual links stay until a member removes them, and
// both take the item's latest state. Every change to a task's links writes a
// history line, and every change emits github.changed for the task (with its
// decision, whose Delivery lists the links) or the decision. Only titles,
// states, branches and authors are kept: bodies never reach the database.

// What Commons knows about an item: from a webhook payload or a GitHub read.
export type LinkItem = {
  kind: GitHubLinkKindValue;
  // owner/name, lower-cased.
  repoFullName: string;
  number: number | null;
  sha: string | null;
  url: string;
  title: string | null;
  state: GitHubLinkStateValue;
  reviewRequested: boolean;
  branch: string | null;
  authorLogin: string | null;
  authorGitHubId: bigint | null;
  mergeSha: string | null;
  mergedAt: Date | null;
  closedAt: Date | null;
};

export type LinkTargets = { tasks: { taskId: string; closing: boolean }[]; decisionIds: string[] };

export const LINK_SELECT = {
  id: true, workspaceId: true, taskId: true, decisionId: true, kind: true, origin: true, repoFullName: true, number: true, sha: true, mergeSha: true,
  url: true, title: true, state: true, reviewRequested: true, closing: true, branch: true, authorLogin: true, authorGitHubId: true,
  mergedAt: true, closedAt: true, updatedAt: true,
} as const satisfies Prisma.GitHubLinkSelect;

export type LinkRow = Prisma.GitHubLinkGetPayload<{ select: typeof LINK_SELECT }>;

export const trimTitle = (title: string | null | undefined) => {
  const value = title?.replace(/\s+/g, " ").trim();
  return value ? value.slice(0, GITHUB_TITLE_MAX) : null;
};

// A pull request's state (FR-52): merged, draft, closed or open.
export function pullState(pull: { state: string; merged?: boolean | null; merged_at?: string | null; draft?: boolean | null }): GitHubLinkStateValue {
  if (pull.merged || pull.merged_at) return "MERGED";
  if (pull.state === "closed") return "CLOSED";
  if (pull.draft) return "DRAFT";
  return "OPEN";
}

export function issueState(issue: { state: string }): GitHubLinkStateValue {
  return issue.state === "closed" ? "CLOSED" : "OPEN";
}

// How far along a task's pull requests are, for list rows and cards (F2.2):
// merged, then in review, open, draft, closed.
const PULL_RANK: Record<string, number> = { MERGED: 5, REVIEW: 4, OPEN: 3, DRAFT: 2, CLOSED: 1, UNKNOWN: 0 };
const pullRank = (link: { state: GitHubLinkStateValue; reviewRequested: boolean }) => PULL_RANK[link.state === "OPEN" && link.reviewRequested ? "REVIEW" : link.state]!;

export function mostAdvancedPull<T extends { state: GitHubLinkStateValue; reviewRequested: boolean }>(links: readonly T[]): T | null {
  let best: T | null = null;
  for (const link of links) if (!best || pullRank(link) > pullRank(best)) best = link;
  return best;
}

// The pull request state per task (rows 2 and 5 show it on rows and cards).
export async function pullRequestStates(db: Db, taskIds: readonly string[]): Promise<Map<string, { state: GitHubLinkStateValue; reviewRequested: boolean }>> {
  const result = new Map<string, { state: GitHubLinkStateValue; reviewRequested: boolean }>();
  if (!taskIds.length) return result;
  const links = await db.gitHubLink.findMany({ where: { taskId: { in: [...taskIds] }, kind: "PULL_REQUEST" }, select: { taskId: true, state: true, reviewRequested: true } });
  const byTask = new Map<string, { state: GitHubLinkStateValue; reviewRequested: boolean }[]>();
  for (const link of links) byTask.set(link.taskId!, [...(byTask.get(link.taskId!) ?? []), link]);
  for (const [taskId, rows] of byTask) {
    const best = mostAdvancedPull(rows);
    if (best) result.set(taskId, { state: best.state, reviewRequested: best.reviewRequested });
  }
  return result;
}

// The value a history line keeps for a link (TaskEvent link_added,
// link_removed, link_state): enough to write "Pull request #118 linked by GitHub".
export function linkHistoryValue(link: Pick<LinkRow, "kind" | "repoFullName" | "number" | "sha" | "title" | "url" | "state" | "reviewRequested">): Prisma.InputJsonObject {
  return { kind: link.kind, repo: link.repoFullName, number: link.number, sha: link.sha, title: link.title, url: link.url, state: link.state, reviewRequested: link.reviewRequested };
}

export async function writeLinkHistory(tx: Tx, entries: { workspaceId: string; taskId: string; field: "link_added" | "link_removed" | "link_state"; from: Prisma.InputJsonObject | null; to: Prisma.InputJsonObject | null }[], actor: WorkActor, now = new Date()) {
  if (!entries.length) return;
  await tx.taskEvent.createMany({
    data: entries.map((entry) => ({
      workspaceId: entry.workspaceId, taskId: entry.taskId, actorId: actorUserId(actor), actorLabel: actorLabel(actor), ruleId: actorRuleId(actor),
      field: entry.field, fromValue: entry.from ?? Prisma.JsonNull, toValue: entry.to ?? Prisma.JsonNull, createdAt: now,
    })),
  });
}

// github.changed for each task (with its decision, so the decision's
// Delivery refreshes) and each decision whose links changed. GitHub and
// Commons send no `by` (FR-70).
export async function emitLinkChanges(db: Db, workspaceId: string, changed: { taskIds: Iterable<string>; decisionIds: Iterable<string> }, actor: WorkActor) {
  const taskIds = [...new Set(changed.taskIds)];
  const decisionIds = new Set(changed.decisionIds);
  const by = actorBy(actor);
  const tasks = taskIds.length ? await db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, decisionId: true } }) : [];
  for (const task of tasks) {
    emitLive({ k: "github.changed", w: workspaceId, i: task.id, ...(task.decisionId ? { x: task.decisionId } : {}), ...by });
    if (task.decisionId) decisionIds.delete(task.decisionId);
  }
  for (const decisionId of decisionIds) emitLive({ k: "github.changed", w: workspaceId, x: decisionId, ...by });
}

const ITEM_FIELDS = ["url", "title", "state", "reviewRequested", "branch", "authorLogin", "authorGitHubId", "mergeSha", "mergedAt", "closedAt"] as const;
const sameValue = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? (a as Date | null)?.getTime() === (b as Date | null)?.getTime() : a === b);

// The item fields that differ from a stored link.
export function itemChanges(row: Pick<LinkRow, (typeof ITEM_FIELDS)[number]>, item: LinkItem): Partial<LinkItem> {
  const changes: Partial<LinkItem> = {};
  for (const field of ITEM_FIELDS) {
    if (!sameValue(row[field], item[field])) (changes as Record<string, unknown>)[field] = item[field];
  }
  return changes;
}

export type SyncResult = {
  // Rows linked after the sync (webhook and manual), with their closing flag.
  linked: LinkRow[];
  added: LinkRow[];
  removed: LinkRow[];
  stateChanged: LinkRow[];
  // Any row added, removed or changed.
  changed: boolean;
};

const itemWhere = (workspaceId: string, item: Pick<LinkItem, "kind" | "repoFullName" | "number" | "sha">): Prisma.GitHubLinkWhereInput => ({
  workspaceId, kind: item.kind, repoFullName: item.repoFullName, ...(item.number !== null ? { number: item.number } : { sha: item.sha }),
});

// Makes one workspace's links of an item match what the item names now
// (FR-51, FR-52): links to newly named tasks and decisions are added,
// WEBHOOK links no longer named are removed (manual links stay), and every
// remaining link takes the item's state. At most 20 targets per item; a task
// or decision already holding 50 links gets no new one.
export async function syncItemLinks(tx: Tx, workspaceId: string, item: LinkItem, targets: LinkTargets, options: { prune: boolean; now?: Date } = { prune: true }): Promise<SyncResult> {
  const actor: WorkActor = { kind: "github" };
  const now = options.now ?? new Date();
  const tasks = targets.tasks.slice(0, MAX_KEYS_PER_ITEM);
  const decisionIds = targets.decisionIds.slice(0, Math.max(0, MAX_KEYS_PER_ITEM - tasks.length));
  const existing = await tx.gitHubLink.findMany({ where: itemWhere(workspaceId, item), select: LINK_SELECT });
  const closingOf = new Map(tasks.map((target) => [target.taskId, target.closing]));
  const wantedDecisions = new Set(decisionIds);
  const result: SyncResult = { linked: [], added: [], removed: [], stateChanged: [], changed: false };
  const history: Parameters<typeof writeLinkHistory>[1] = [];

  for (const row of existing) {
    const named = row.taskId ? closingOf.has(row.taskId) : wantedDecisions.has(row.decisionId!);
    if (!named && row.origin === "WEBHOOK" && options.prune) {
      await tx.gitHubLink.delete({ where: { id: row.id } });
      result.removed.push(row);
      if (row.taskId) history.push({ workspaceId, taskId: row.taskId, field: "link_removed", from: linkHistoryValue(row), to: null });
      continue;
    }
    // A key no longer named (a manual link that stays) is no longer closing.
    const closing = named && row.taskId ? (closingOf.get(row.taskId) ?? false) : false;
    const changes = { ...itemChanges(row, item), ...(row.closing !== closing ? { closing } : {}) };
    const stateChanged = row.state !== item.state || row.reviewRequested !== item.reviewRequested;
    let current = row;
    if (Object.keys(changes).length) {
      current = await tx.gitHubLink.update({ where: { id: row.id }, data: changes, select: LINK_SELECT });
      result.changed = true;
    }
    if (stateChanged) {
      result.stateChanged.push(current);
      if (row.taskId) history.push({ workspaceId, taskId: row.taskId, field: "link_state", from: linkHistoryValue(row), to: linkHistoryValue(current) });
    }
    result.linked.push(current);
  }

  // New targets: only tasks and decisions of this workspace (a key or a
  // decision link of another workspace links nothing).
  const linkedTasks = new Set(existing.map((row) => row.taskId).filter(Boolean));
  const linkedDecisions = new Set(existing.map((row) => row.decisionId).filter(Boolean));
  const newTaskIds = tasks.map((target) => target.taskId).filter((id) => !linkedTasks.has(id));
  const newDecisionIds = decisionIds.filter((id) => !linkedDecisions.has(id));
  const [taskCounts, decisionCounts] = await Promise.all([
    newTaskIds.length ? tx.gitHubLink.groupBy({ by: ["taskId"], where: { taskId: { in: newTaskIds } }, _count: { _all: true } }) : [],
    newDecisionIds.length ? tx.gitHubLink.groupBy({ by: ["decisionId"], where: { decisionId: { in: newDecisionIds } }, _count: { _all: true } }) : [],
  ]);
  const full = new Set([
    ...taskCounts.filter((row) => row._count._all >= MAX_LINKS_PER_ITEM).map((row) => row.taskId),
    ...decisionCounts.filter((row) => row._count._all >= MAX_LINKS_PER_ITEM).map((row) => row.decisionId),
  ]);
  const base = {
    workspaceId, kind: item.kind, origin: "WEBHOOK" as const, repoFullName: item.repoFullName, number: item.number, sha: item.sha, url: item.url,
    title: item.title, state: item.state, reviewRequested: item.reviewRequested, branch: item.branch, authorLogin: item.authorLogin,
    authorGitHubId: item.authorGitHubId, mergeSha: item.mergeSha, mergedAt: item.mergedAt, closedAt: item.closedAt,
  };
  for (const taskId of newTaskIds) {
    if (full.has(taskId)) continue;
    const created = await tx.gitHubLink.create({ data: { ...base, taskId, closing: closingOf.get(taskId) ?? false, createdAt: now }, select: LINK_SELECT });
    result.added.push(created);
    result.linked.push(created);
    history.push({ workspaceId, taskId, field: "link_added", from: null, to: linkHistoryValue(created) });
  }
  for (const decisionId of newDecisionIds) {
    if (full.has(decisionId)) continue;
    const created = await tx.gitHubLink.create({ data: { ...base, decisionId, createdAt: now }, select: LINK_SELECT });
    result.added.push(created);
    result.linked.push(created);
  }

  if (result.added.length || result.removed.length) result.changed = true;
  await writeLinkHistory(tx, history, actor, now);
  if (result.changed) {
    const touched = [...result.linked, ...result.removed];
    await emitLinkChanges(tx, workspaceId, {
      taskIds: touched.map((row) => row.taskId).filter((id): id is string => Boolean(id)),
      decisionIds: touched.map((row) => row.decisionId).filter((id): id is string => Boolean(id)),
    }, actor);
  }
  return result;
}

// Links for one task or decision, newest first, as views (FR-52 to FR-54).
export async function linkViews(db: Db, workspaceId: string, where: { taskId: string } | { decisionId: string }, viewer: { canRefresh: (repoFullName: string) => boolean }): Promise<GitHubLinkView[]> {
  const rows = await db.gitHubLink.findMany({ where: { workspaceId, ...where }, select: LINK_SELECT, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: MAX_LINKS_PER_ITEM });
  const members = await membersForGitHubIds(db, workspaceId, rows.map((row) => row.authorGitHubId));
  return rows.map((row) => toLinkView(row, members, viewer));
}

export function toLinkView(row: LinkRow, members: Map<string, GitHubLinkView["author"]["member"] & object>, viewer: { canRefresh: (repoFullName: string) => boolean }): GitHubLinkView {
  return {
    id: row.id,
    kind: row.kind,
    origin: row.origin,
    repoFullName: row.repoFullName,
    number: row.number,
    sha: row.sha,
    url: row.url,
    title: row.title,
    state: row.state,
    reviewRequested: row.reviewRequested,
    closing: row.closing,
    branch: row.branch,
    author: { login: row.authorLogin, member: row.authorGitHubId !== null ? members.get(String(row.authorGitHubId)) ?? null : null },
    mergedAt: row.mergedAt,
    closedAt: row.closedAt,
    updatedAt: row.updatedAt,
    // Webhook links go when the key leaves the item on GitHub (Permissions).
    viewer: { canRemove: row.origin === "MANUAL", canRefresh: viewer.canRefresh(row.repoFullName) },
  };
}
