import { WHY_COMMENT_MIN_MS } from "../../../lib/work/limits";
import { formatKey } from "../../../lib/work/keys";
import { whyCommentBody, whyCommentQualifies, type WhyCommentEntry } from "../../../lib/work/why-comment";
import { redis } from "../../cache/redis";
import { prisma } from "../../db/prisma";
import { getGitHubClient } from "../../github/client";
import { WorkEventDeferred } from "../deferred";
import { recordWorkEvent, type WorkEventRecord } from "../events";

// "Why is this here?" pull request comments (work FRD, F14.4, FR-59; TDD,
// Why is this here?). The GitHub App keeps one comment per pull request per
// workspace: posted when the pull request is first linked to a task with a
// decision (or to a decision), edited when its links or their decisions
// change, and turned into the unlinked text when no link remains. Only while
// the workspace's connection has comments on: turning them off stops new
// comments and edits.
//
// LINKS_CHANGED (written by the webhook and link changes with { repo,
// prNumber }, and optionally the whyCommentId of a link row just removed)
// refreshes one pull request. DECISION_FINALIZED and DECISION_SUPERSEDED
// write a LINKS_CHANGED for each pull request linked to the decision or its
// tasks, so a decision event is never held up by a comment waiting for its
// minute.
//
// The comment id is kept on every link row of the pull request (so removing
// one link keeps it) and in Redis for 30 days (so removing the last one can
// still edit it, and linking again reuses it). An edit waits until a minute
// has passed since the last one (WorkEventDeferred: the event is retried by a
// later run); an event older than the last refresh is already reflected.

const COMMENT_MEMORY_SECONDS = 30 * 24 * 60 * 60;
// A refresh that started this soon after a change may not have seen it.
const REFLECTED_MARGIN_MS = 10_000;

export type PullRef = { workspaceId: string; repoFullName: string; number: number };

type Remembered = { id: string; at: number };

const memoryKey = (pull: PullRef) => `why:comment:${pull.workspaceId}:${pull.repoFullName}#${pull.number}`;

function appOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

async function remembered(pull: PullRef): Promise<Remembered | null> {
  try {
    const raw = await redis.get(memoryKey(pull));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Remembered>;
    return typeof value.id === "string" && /^\d+$/.test(value.id) && typeof value.at === "number" ? { id: value.id, at: value.at } : null;
  } catch {
    return null;
  }
}

async function remember(pull: PullRef, value: Remembered): Promise<void> {
  try {
    await redis.set(memoryKey(pull), JSON.stringify(value), "EX", COMMENT_MEMORY_SECONDS);
  } catch {
    // The link rows keep the id while any link remains.
  }
}

// The installation that comments for this workspace: a connection with
// comments on, not suspended, covering the repository.
async function commentingInstallation(pull: PullRef): Promise<number | null> {
  const repo = await prisma.gitHubRepository.findFirst({
    where: {
      fullName: { equals: pull.repoFullName, mode: "insensitive" },
      removedAt: null,
      installation: { suspendedAt: null, connections: { some: { workspaceId: pull.workspaceId, whyComments: true } } },
    },
    select: { installation: { select: { installationId: true } } },
  });
  return repo ? Number(repo.installation.installationId) : null;
}

const DECISION_SELECT = { id: true, number: true, question: true, status: true, deletedAt: true } as const;

// What the comment names: each linked task (with its decision, unless
// deleted) and each linked decision, oldest link first, once each.
async function pullEntries(pull: PullRef) {
  const rows = await prisma.gitHubLink.findMany({
    where: { workspaceId: pull.workspaceId, kind: "PULL_REQUEST", repoFullName: pull.repoFullName, number: pull.number },
    select: {
      id: true, whyCommentId: true, whyCommentAt: true,
      task: { select: { id: true, number: true, title: true, workspace: { select: { taskPrefix: true } }, decision: { select: DECISION_SELECT } } },
      decision: { select: DECISION_SELECT },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const entries: WhyCommentEntry[] = [];
  const seen = new Set<string>();
  const decisionOf = (decision: { id: string; number: number | null; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED"; deletedAt: Date | null } | null) =>
    decision && !decision.deletedAt ? { id: decision.id, number: decision.number, question: decision.question, status: decision.status } : null;
  for (const row of rows) {
    if (row.task) {
      if (seen.has(row.task.id)) continue;
      seen.add(row.task.id);
      entries.push({ kind: "task", key: formatKey(row.task.workspace.taskPrefix ?? "TASK", row.task.number), title: row.task.title, decision: decisionOf(row.task.decision) });
    } else {
      const decision = decisionOf(row.decision);
      if (!decision || seen.has(decision.id)) continue;
      seen.add(decision.id);
      entries.push({ kind: "decision", decision });
    }
  }
  return { rows, entries };
}

export type RefreshOutcome = "created" | "updated" | "skipped";

// Creates or edits the comment of one pull request in one workspace. `since`
// is when the change being reflected happened.
export async function refreshWhyComment(pull: PullRef, options: { since: Date; commentId?: string | null; now?: Date }): Promise<RefreshOutcome> {
  const client = getGitHubClient();
  if (!client) return "skipped";
  const installationId = await commentingInstallation(pull);
  if (installationId === null) return "skipped";

  // One refresh per pull request at a time, so two processors never both create.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${memoryKey(pull)}))`;
    const now = options.now ?? new Date();
    const { rows, entries } = await pullEntries(pull);
    const memory = await remembered(pull);
    const onRow = rows.find((row) => row.whyCommentId !== null);
    const lastAt = Math.max(0, ...rows.map((row) => row.whyCommentAt?.getTime() ?? 0), memory?.at ?? 0);
    const commentId = onRow?.whyCommentId?.toString() ?? options.commentId ?? memory?.id ?? null;

    if (commentId) {
      if (lastAt - options.since.getTime() > REFLECTED_MARGIN_MS) return "skipped";
      if (now.getTime() - lastAt < WHY_COMMENT_MIN_MS) throw new WorkEventDeferred("This pull request's comment changed less than a minute ago.");
    } else if (!whyCommentQualifies(entries)) {
      return "skipped";
    }

    const body = whyCommentBody({ origin: appOrigin(), workspaceId: pull.workspaceId, entries });
    let id = commentId;
    if (id) {
      await client.updateComment(installationId, pull.repoFullName, Number(id), body);
    } else {
      id = String((await client.createComment(installationId, pull.repoFullName, pull.number, body)).id);
    }
    if (rows.length) {
      await tx.gitHubLink.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { whyCommentId: BigInt(id), whyCommentAt: now } });
    }
    await remember(pull, { id, at: now.getTime() });
    return commentId ? "updated" : "created";
  }, { maxWait: 10_000, timeout: 30_000 });
}

// Pull requests linked to a decision, directly or through its tasks.
async function pullsOfDecision(workspaceId: string, decisionId: string): Promise<{ repoFullName: string; number: number }[]> {
  const rows = await prisma.gitHubLink.findMany({
    where: { workspaceId, kind: "PULL_REQUEST", number: { not: null }, OR: [{ decisionId }, { task: { decisionId } }] },
    select: { repoFullName: true, number: true },
    distinct: ["repoFullName", "number"],
  });
  return rows.map((row) => ({ repoFullName: row.repoFullName, number: row.number! }));
}

function stringPayload(event: WorkEventRecord, key: string): string | null {
  const value = event.payload[key];
  return typeof value === "string" && value ? value : null;
}

export async function whyCommentHandler(event: WorkEventRecord): Promise<void> {
  if (event.kind === "LINKS_CHANGED") {
    const repo = stringPayload(event, "repo");
    const number = event.payload.prNumber;
    if (!repo || typeof number !== "number" || !Number.isSafeInteger(number)) return;
    const commentId = stringPayload(event, "whyCommentId");
    await refreshWhyComment(
      { workspaceId: event.workspaceId, repoFullName: repo.toLowerCase(), number },
      { since: event.createdAt, commentId: commentId && /^\d+$/.test(commentId) ? commentId : null },
    );
    return;
  }
  if ((event.kind === "DECISION_FINALIZED" || event.kind === "DECISION_SUPERSEDED") && event.decisionId) {
    // Nothing to do unless a connection comments here.
    if (!getGitHubClient()) return;
    const commenting = await prisma.gitHubConnection.count({ where: { workspaceId: event.workspaceId, whyComments: true } });
    if (!commenting) return;
    const pulls = await pullsOfDecision(event.workspaceId, event.decisionId);
    if (!pulls.length) return;
    const decisionId = event.decisionId;
    await prisma.$transaction(async (tx) => {
      for (const pull of pulls) {
        await recordWorkEvent(tx, { workspaceId: event.workspaceId, kind: "LINKS_CHANGED", decisionId, payload: { repo: pull.repoFullName, prNumber: pull.number } });
      }
    });
  }
}
