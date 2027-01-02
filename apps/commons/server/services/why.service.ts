import type { GitHubLinkView } from "@repo/validators/github";
import type { MemberRef, TaskSource } from "@repo/validators/task";
import { WHY_EXCERPT_MAX, type WhyChain, type WhyForTaskInput, type WhyLookupInput, type WhyMatch, type WhyResult, type WhySource } from "@repo/validators/why";
import { Prisma } from "../../app/generated/prisma/client";

import { templateValues } from "../../lib/decision-templates";
import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { conversationSourceTitle } from "../../lib/realtime/labels";
import { isSha, parseGitHubUrl } from "../../lib/work/github-urls";
import { formatKey } from "../../lib/work/keys";
import { MAX_LINKS_PER_ITEM, MAX_KEYS_PER_ITEM } from "../../lib/work/limits";
import { markdownToPlain } from "../../lib/work/plain";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { getGitHubClient } from "../github/client";
import { githubConfigured } from "../github/config";
import { captureError } from "../observability/sentry";
import { canReadPage } from "../pages/page.access";
import { deliveryCounts, emptyCounts } from "../work/delivery";
import { requireWorkMember } from "../work/work.access";
import { activityActorLabel } from "./activity.service";
import { canReadConversation } from "./conversation.access";
import { conversationSourceFor, pageSourceFor } from "./decision.sources";
import { fullMemberWhere, isFullMemberOf } from "../enterprise/membership";

// "Why is this here?" (work FRD, F3.2, F14, FR-56 to FR-58; TDD, Why is this
// here?): from a task, or from a GitHub pull request, issue or commit, back
// to the decision it serves and where that decision came from.
//
// Everything here is read inside the viewer's own workspaces: a lookup only
// queries links of workspaces they belong to, so a link, task or decision of
// another workspace is never returned. Decisions and tasks are readable by the
// whole workspace; their sources follow the H2 to H4 rules, so a private
// conversation or page shows a generic title and no link to people who
// cannot read it.

type Db = typeof prisma;

const MAX_MATCHES = MAX_LINKS_PER_ITEM;
// pullsForCommit answers are kept 10 minutes (FR-58).
const COMMIT_CACHE_SECONDS = 600;
const NO_INPUT = "Paste a pull request, issue or commit link, or a commit SHA.";

const USER_SELECT = { id: true, name: true, username: true, avatarKey: true } as const;

const CHAIN_TASK_SELECT = {
  id: true, workspaceId: true, number: true, title: true, status: true, decisionId: true,
  sourceKind: true, sourceQuote: true, sourcePageId: true, sourcePageBlockId: true, sourceMessageId: true, sourceConversationId: true, sourceCommentId: true,
  assignee: { select: USER_SELECT },
  workspace: { select: { taskPrefix: true } },
} as const satisfies Prisma.TaskSelect;

type ChainTask = Prisma.TaskGetPayload<{ select: typeof CHAIN_TASK_SELECT }>;

const CHAIN_DECISION_SELECT = {
  id: true, workspaceId: true, number: true, question: true, status: true, outcome: true, decidedAt: true, deliveredAt: true,
  type: true, rationale: true, alternatives: true, followUp: true, templateFields: true,
  sourceDiscussionId: true, sourceDiscussionTitle: true, sourceCommentId: true, sourceMessageId: true, sourceConversationId: true,
  sourcePollId: true, sourcePageId: true, sourcePageBlockId: true, sourceQuote: true,
  owner: { select: USER_SELECT },
} as const satisfies Prisma.DecisionSelect;

type ChainDecision = Prisma.DecisionGetPayload<{ select: typeof CHAIN_DECISION_SELECT }>;

type UserRow = { id: string; name: string | null; username: string; avatarKey: string | null };

// ---------------------------------------------------------------------------
// Chains (F3.2, FR-56)
// ---------------------------------------------------------------------------

// The first 280 characters of the rationale, or of the first template field
// for types without one, as plain text.
export function decisionExcerpt(decision: Pick<ChainDecision, "type" | "rationale" | "alternatives" | "followUp" | "templateFields">): string | null {
  const values = templateValues(decision);
  const text = decision.rationale?.trim() || Object.values(values)[0]?.trim() || "";
  const plain = markdownToPlain(text, WHY_EXCERPT_MAX);
  return plain || null;
}

async function memberIds(db: Db, workspaceId: string, userIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Set();
  const rows = await db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: ids } }, select: { userId: true } });
  return new Set(rows.map((row) => row.userId));
}

function memberRef(user: UserRow | null, members: Set<string>): MemberRef | null {
  if (!user) return null;
  return { id: user.id, label: activityActorLabel(user), avatarKey: user.avatarKey, member: members.has(user.id) };
}

// Where the decision came from, in the order the record reads it: a page, a
// message or poll in a conversation, a comment, a discussion (or its poll).
async function decisionSourceFor(db: Db, userId: string, decision: ChainDecision): Promise<WhySource | null> {
  const base = `/workspace/${decision.workspaceId}`;
  if (decision.sourcePageId) {
    const page = await pageSourceFor(db, userId, decision);
    if (!page) return null;
    return {
      kind: "page",
      title: page.visible ? pageTitleOrUntitled(page.title) : page.title,
      href: page.visible && page.pageId ? `${base}/pages/${page.pageId}${page.blockId ? `#b-${page.blockId}` : ""}` : null,
      readable: page.visible,
    };
  }
  if (decision.sourceConversationId) {
    const conversation = await conversationSourceFor(db, userId, decision);
    if (!conversation) return null;
    const href = conversation.visible && conversation.conversationId
      ? `${base}/c/${conversation.conversationId}${conversation.messageId ? `?m=${conversation.messageId}` : ""}`
      : null;
    return { kind: decision.sourcePollId ? "poll" : "message", title: conversation.title, href, readable: conversation.visible };
  }
  if (decision.sourceDiscussionId) {
    const discussion = `${base}/discussions/${decision.sourceDiscussionId}`;
    if (decision.sourcePollId) return { kind: "poll", title: decision.sourceDiscussionTitle, href: discussion, readable: true };
    if (decision.sourceCommentId) return { kind: "comment", title: decision.sourceDiscussionTitle, href: `${discussion}#comment-${decision.sourceCommentId}`, readable: true };
    return { kind: "discussion", title: decision.sourceDiscussionTitle, href: discussion, readable: true };
  }
  return null;
}

const PRIVATE_CONVERSATION_TITLE: Record<string, string> = { DIRECT: "From a direct message", GROUP: "From a direct message", PRIVATE_CHANNEL: "From a private channel" };

// The task's own source (FR-19, FR-26, FR-28), private sources generic for
// people who cannot read them (NFR-14), as the task page shows it.
async function taskSourceFor(db: Db, userId: string, task: ChainTask): Promise<TaskSource | null> {
  switch (task.sourceKind) {
    case "FOLLOW_UP":
      return { kind: "FOLLOW_UP", quote: task.sourceQuote, decisionId: task.decisionId };
    case "ACTION_ITEM": {
      const page = task.sourcePageId ? await db.page.findUnique({ where: { id: task.sourcePageId }, select: { title: true } }) : null;
      const readable = Boolean(page && task.sourcePageId && await canReadPage(db, userId, task.sourcePageId));
      return {
        kind: "ACTION_ITEM", quote: task.sourceQuote, readable,
        pageId: readable ? task.sourcePageId : null, blockId: readable ? task.sourcePageBlockId : null,
        title: readable && page ? pageTitleOrUntitled(page.title) : "From a private page",
      };
    }
    case "MESSAGE": {
      const conversation = task.sourceConversationId
        ? await db.conversation.findUnique({ where: { id: task.sourceConversationId }, select: { kind: true, name: true } })
        : null;
      const readable = Boolean(conversation && task.sourceConversationId && await canReadConversation(db, userId, task.sourceConversationId));
      const title = !conversation ? "From a message"
        : readable ? conversationSourceTitle(conversation.kind, conversation.name)
          : PRIVATE_CONVERSATION_TITLE[conversation.kind] ?? "From a message";
      return {
        kind: "MESSAGE", quote: task.sourceQuote, readable, title,
        conversationId: readable ? task.sourceConversationId : null, messageId: readable ? task.sourceMessageId : null,
      };
    }
    case "COMMENT": {
      const comment = task.sourceCommentId
        ? await db.comment.findFirst({ where: { id: task.sourceCommentId, workspaceId: task.workspaceId }, select: { discussionId: true, discussion: { select: { title: true } } } })
        : null;
      return {
        kind: "COMMENT", quote: task.sourceQuote, readable: Boolean(comment), title: comment?.discussion.title ?? "From a comment",
        discussionId: comment?.discussionId ?? null, commentId: comment ? task.sourceCommentId : null,
      };
    }
    default:
      return null;
  }
}

type ChainSubject = { workspaceId: string; task: ChainTask | null; decisionId: string | null };

// One chain per subject (a task, or a decision linked without a task), with
// one query per kind of record for the whole list.
async function buildChains(db: Db, userId: string, subjects: ChainSubject[]): Promise<WhyChain[]> {
  const decisionIds = [...new Set(subjects.map((subject) => subject.task?.decisionId ?? subject.decisionId).filter((id): id is string => Boolean(id)))];
  const decisions = decisionIds.length
    ? await db.decision.findMany({ where: { id: { in: decisionIds }, deletedAt: null }, select: CHAIN_DECISION_SELECT })
    : [];
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  const counts = await deliveryCounts(db, decisions.map((decision) => decision.id));

  // Members per workspace: assignees and owners who left show as former members.
  const people = new Map<string, string[]>();
  const addPerson = (workspaceId: string, user: UserRow | null) => {
    if (!user) return;
    people.set(workspaceId, [...(people.get(workspaceId) ?? []), user.id]);
  };
  for (const subject of subjects) addPerson(subject.workspaceId, subject.task?.assignee ?? null);
  for (const decision of decisions) addPerson(decision.workspaceId, decision.owner);
  const members = new Map<string, Set<string>>();
  await Promise.all([...people].map(async ([workspaceId, ids]) => members.set(workspaceId, await memberIds(db, workspaceId, ids))));
  const membersOf = (workspaceId: string) => members.get(workspaceId) ?? new Set<string>();

  const sources = new Map<string, Promise<WhySource | null>>();
  const sourceOf = (decision: ChainDecision) => {
    if (!sources.has(decision.id)) sources.set(decision.id, decisionSourceFor(db, userId, decision));
    return sources.get(decision.id)!;
  };

  return Promise.all(subjects.map(async (subject): Promise<WhyChain> => {
    const task = subject.task;
    const decision = byId.get(task?.decisionId ?? subject.decisionId ?? "") ?? null;
    const [decisionSource, taskSource] = await Promise.all([
      decision ? sourceOf(decision) : null,
      task ? taskSourceFor(db, userId, task) : null,
    ]);
    const count = decision ? counts.get(decision.id) ?? emptyCounts() : null;
    return {
      task: task ? {
        id: task.id,
        workspaceId: task.workspaceId,
        key: formatKey(task.workspace.taskPrefix ?? "TASK", task.number),
        title: task.title,
        status: task.status,
        assignee: memberRef(task.assignee, membersOf(task.workspaceId)),
      } : null,
      decision: decision && count ? {
        id: decision.id,
        number: decision.number,
        question: decision.question,
        status: decision.status,
        // The outcome shows once decided (F3.2).
        outcome: decision.status === "PROPOSED" ? null : decision.outcome?.trim() || null,
        owner: memberRef(decision.owner, membersOf(decision.workspaceId)),
        decidedAt: decision.decidedAt,
        excerpt: decisionExcerpt(decision),
        delivery: { ...count, delivered: Boolean(decision.deliveredAt), deliveredAt: decision.deliveredAt },
      } : null,
      decisionSource,
      taskSource,
    };
  }));
}

// The Why panel on a task (FR-56). NOT_FOUND for tasks of other workspaces.
async function forTask(userId: string, input: WhyForTaskInput): Promise<WhyChain> {
  await requireWorkMember(prisma, userId, input.workspaceId);
  const task = await prisma.task.findFirst({ where: { id: input.taskId, workspaceId: input.workspaceId }, select: CHAIN_TASK_SELECT });
  if (!task) throw new AppError("NOT_FOUND", "Task not found.");
  const [chain] = await buildChains(prisma, userId, [{ workspaceId: task.workspaceId, task, decisionId: null }]);
  return chain!;
}

// ---------------------------------------------------------------------------
// Lookup (FR-57, FR-58)
// ---------------------------------------------------------------------------

const LINK_SELECT = {
  id: true, workspaceId: true, kind: true, origin: true, repoFullName: true, number: true, sha: true, url: true, title: true, state: true,
  reviewRequested: true, closing: true, branch: true, authorLogin: true, authorGitHubId: true, mergedAt: true, closedAt: true, updatedAt: true, createdAt: true,
  decisionId: true,
  task: { select: CHAIN_TASK_SELECT },
} as const satisfies Prisma.GitHubLinkSelect;

type LinkRow = Prisma.GitHubLinkGetPayload<{ select: typeof LINK_SELECT }>;

type ParsedInput =
  | { kind: "PULL_REQUEST" | "ISSUE"; repoFullName: string; number: number; sha: null }
  | { kind: "COMMIT" | "SHA"; repoFullName: string | null; number: null; sha: string };

export function parseWhyInput(input: WhyLookupInput): ParsedInput {
  const text = input.text.trim();
  const ref = parseGitHubUrl(text);
  if (ref) {
    return ref.kind === "COMMIT"
      ? { kind: "COMMIT", repoFullName: ref.repoFullName, number: null, sha: ref.sha }
      : { kind: ref.kind, repoFullName: ref.repoFullName, number: ref.number, sha: null };
  }
  if (isSha(text)) return { kind: "SHA", repoFullName: input.repo?.toLowerCase() ?? null, number: null, sha: text.toLowerCase() };
  throw new AppError("BAD_REQUEST", NO_INPUT);
}

// Members matched to GitHub authors through their GitHub sign-in (FR-54),
// resolved at read time so erasure removes the match.
async function githubMembers(db: Db, workspaceId: string, ids: (bigint | null)[]): Promise<Map<string, MemberRef>> {
  const wanted = [...new Set(ids.filter((id): id is bigint => id !== null).map(String))];
  if (!wanted.length) return new Map();
  const rows = await db.oAuthAccount.findMany({
    where: { provider: "GITHUB", providerUserId: { in: wanted }, user: { memberships: isFullMemberOf(workspaceId) } },
    select: { providerUserId: true, user: { select: USER_SELECT } },
  });
  return new Map(rows.map((row) => [row.providerUserId, { id: row.user.id, label: activityActorLabel(row.user), avatarKey: row.user.avatarKey, member: true }]));
}

function linkView(row: LinkRow, members: Map<string, MemberRef>): GitHubLinkView {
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
    // The lookup only reads; links are changed from their task or decision.
    viewer: { canRemove: false, canRefresh: false },
  };
}

// Links by repository and number (pull requests and issues share numbers on
// GitHub, so either kind matches).
async function linksByNumber(db: Db, workspaceIds: string[], repoFullName: string, numbers: number[]): Promise<string[]> {
  if (!numbers.length) return [];
  const rows = await db.gitHubLink.findMany({
    where: { workspaceId: { in: workspaceIds }, repoFullName, number: { in: numbers }, kind: { not: "COMMIT" } },
    select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: MAX_MATCHES,
  });
  return rows.map((row) => row.id);
}

// Links by commit: a stored commit or merge commit that starts with the SHA,
// or a short SHA kept from a manual link that the SHA starts with.
async function linksBySha(db: Db, workspaceIds: string[], repoFullName: string | null, sha: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "GitHubLink"
    WHERE "workspaceId" IN (${Prisma.join(workspaceIds)})
      ${repoFullName ? Prisma.sql`AND "repoFullName" = ${repoFullName}` : Prisma.empty}
      AND ("sha" LIKE ${`${sha}%`} OR "mergeSha" LIKE ${`${sha}%`} OR (length("sha") >= 7 AND ${sha}::text LIKE "sha" || '%'))
    ORDER BY "createdAt" DESC, "id"
    LIMIT ${MAX_MATCHES}`;
  return rows.map((row) => row.id);
}

// The installation that can read a repository for one of the viewer's
// workspaces: connected, not suspended, the repository still covered.
async function installationFor(db: Db, workspaceIds: string[], repoFullName: string): Promise<number | null> {
  const repo = await db.gitHubRepository.findFirst({
    where: {
      fullName: { equals: repoFullName, mode: "insensitive" },
      removedAt: null,
      installation: { suspendedAt: null, connections: { some: { workspaceId: { in: workspaceIds } } } },
    },
    select: { installation: { select: { installationId: true } } },
  });
  return repo ? Number(repo.installation.installationId) : null;
}

const commitCacheKey = (repoFullName: string, sha: string) => `why:${repoFullName}:${sha}`;

async function cachedPulls(repoFullName: string, sha: string): Promise<number[] | null> {
  try {
    const raw = await redis.get(commitCacheKey(repoFullName, sha));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isSafeInteger(value)) : null;
  } catch {
    // Without Redis every lookup asks GitHub (FR-58 still holds).
    return null;
  }
}

async function cachePulls(repoFullName: string, sha: string, numbers: number[]): Promise<void> {
  try {
    await redis.set(commitCacheKey(repoFullName, sha), JSON.stringify(numbers), "EX", COMMIT_CACHE_SECONDS);
  } catch {
    // The answer is only a cache.
  }
}

// FR-58: the pull requests that contain a commit, from GitHub, cached for
// 10 minutes. Skipped without the App or without a connection covering the
// repository; a GitHub failure answers nothing rather than an error.
async function pullsContaining(workspaceIds: string[], repoFullName: string, sha: string): Promise<number[]> {
  const client = getGitHubClient();
  if (!client) return [];
  const installationId = await installationFor(prisma, workspaceIds, repoFullName);
  if (installationId === null) return [];
  const cached = await cachedPulls(repoFullName, sha);
  if (cached) return cached;
  try {
    const numbers = (await client.pullsForCommit(installationId, repoFullName, sha)).filter((value) => Number.isSafeInteger(value) && value > 0).slice(0, MAX_KEYS_PER_ITEM);
    await cachePulls(repoFullName, sha, numbers);
    return numbers;
  } catch (error) {
    captureError(error, { area: "why-lookup", repo: repoFullName });
    return [];
  }
}

async function matchesFor(userId: string, ids: string[]): Promise<WhyMatch[]> {
  if (!ids.length) return [];
  const rows = await prisma.gitHubLink.findMany({ where: { id: { in: ids } }, select: LINK_SELECT });
  const workspaceIds = [...new Set(rows.map((row) => row.workspaceId))];
  const workspaces = new Map((await prisma.workspace.findMany({ where: { id: { in: workspaceIds } }, select: { id: true, name: true } })).map((workspace) => [workspace.id, workspace.name]));
  const nameOf = (workspaceId: string) => workspaces.get(workspaceId) ?? "";
  rows.sort((a, b) => nameOf(a.workspaceId).localeCompare(nameOf(b.workspaceId)) || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
  const authors = new Map(await Promise.all(workspaceIds.map(async (workspaceId) =>
    [workspaceId, await githubMembers(prisma, workspaceId, rows.filter((row) => row.workspaceId === workspaceId).map((row) => row.authorGitHubId))] as const)));
  const chains = await buildChains(prisma, userId, rows.map((row) => ({ workspaceId: row.workspaceId, task: row.task, decisionId: row.decisionId })));
  return rows.map((row, index) => ({
    workspace: { id: row.workspaceId, name: nameOf(row.workspaceId) },
    link: linkView(row, authors.get(row.workspaceId) ?? new Map()),
    chains: [chains[index]!],
  }));
}

// FR-57: every link in the viewer's workspaces that matches a pull request,
// issue or commit URL, or a SHA prefix of at least 7, with the tasks and
// decision chains; FR-58 for commits no link names yet.
async function lookup(userId: string, input: WhyLookupInput): Promise<WhyResult> {
  const parsed = parseWhyInput(input);
  const memberships = await prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspaceId: true } });
  const workspaceIds = memberships.map((membership) => membership.workspaceId);
  const configured = githubConfigured();
  const result: WhyResult = {
    input: { kind: parsed.kind, repoFullName: parsed.repoFullName, number: parsed.number, sha: parsed.sha },
    matches: [],
    resolvedThrough: null,
    githubConfigured: configured,
  };
  if (!workspaceIds.length) return result;

  if (parsed.number !== null) {
    result.matches = await matchesFor(userId, await linksByNumber(prisma, workspaceIds, parsed.repoFullName, [parsed.number]));
    return result;
  }
  const stored = await linksBySha(prisma, workspaceIds, parsed.repoFullName, parsed.sha);
  if (stored.length || !parsed.repoFullName) {
    result.matches = await matchesFor(userId, stored);
    return result;
  }
  const numbers = await pullsContaining(workspaceIds, parsed.repoFullName, parsed.sha);
  if (numbers.length) {
    result.resolvedThrough = { repoFullName: parsed.repoFullName, numbers };
    result.matches = await matchesFor(userId, await linksByNumber(prisma, workspaceIds, parsed.repoFullName, numbers));
  }
  return result;
}

export const whyService = { forTask, lookup };
