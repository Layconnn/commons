import type { Prisma } from "../../app/generated/prisma/client";
import { authorityLabel, type AuthorityTeams } from "../../lib/enterprise/authority";
import { CAPABILITIES } from "../../lib/enterprise/capabilities";
import { AUDIT_BACKGROUND_EXPORT_MAX, EXPORT_PAGE_SIZE } from "../../lib/enterprise/limits";
import { toCsv } from "../../lib/pages/csv";
import { formatKey, proposePrefix } from "../../lib/work/keys";
import { auditFile } from "../audit/audit.service";
import { prisma } from "../db/prisma";
import { activityActorLabel } from "../services/activity.service";
import { isPrivateConversation } from "../services/conversation.access";
import { workspacePageFiles } from "../services/page-export.service";
import type { ExportEntry } from "./export-zip";

// What a workspace export holds (H7 FRD, FR-74): everything the whole
// workspace can read, a page of rows at a time. Private channels, direct and
// group messages and private pages are never read here, and a decision that
// came from one says only that. Secrets (tokens, client secrets, signing
// secrets) are not part of it.

const DECISIONS_AT_ONCE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const FORMER = "Former member";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const time = (value: Date | null) => value?.toISOString() ?? "";
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? "";
const person = { select: { name: true, username: true } } as const;
type Person = { name: string | null; username: string } | null;
const nameOf = (user: Person) => (user ? activityActorLabel(user) : null);

// "which-database-should-we-use": safe in every file system.
export function slugOf(title: string): string {
  return title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
}

// Rows by id, a page at a time.
async function* paged<Row extends { id: string }>(size: number, read: (after: string | undefined) => Promise<Row[]>): AsyncGenerator<Row[]> {
  for (let after: string | undefined; ;) {
    const rows = await read(after);
    if (rows.length) yield rows;
    if (rows.length < size) return;
    after = rows[rows.length - 1]!.id;
  }
}

async function workspaceFile(workspaceId: string) {
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: {
      id: true, name: true, slug: true, createdAt: true, channelCreation: true, taskPrefix: true,
      cyclesEnabled: true, cycleWeeks: true, cycleStartDay: true, cycleTimeZone: true, cycleRollover: true, aiEnabled: true,
      messageRetentionDays: true, retentionStartsAt: true, auditRetentionDays: true, ssoEnabled: true, ssoRequired: true,
      owner: person,
      teams: {
        select: { id: true, name: true, handle: true, description: true, archivedAt: true, createdAt: true, members: { select: { userId: true, isLead: true } } },
        orderBy: { handle: "asc" },
      },
      capabilityPolicies: { select: { capability: true, lowestRole: true, updatedAt: true } },
      capabilityGrants: { select: { capability: true, teamId: true, userId: true, scope: true, createdAt: true }, orderBy: { createdAt: "asc" } },
    },
  });
  // membership: guest-aware (guests are listed with their role)
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { userId: true, role: true, createdAt: true, guestExpiresAt: true, user: { select: { name: true, username: true, email: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const { teams, capabilityPolicies, capabilityGrants, owner, ...settings } = workspace;
  const labels = new Map(members.map((member) => [member.userId, activityActorLabel(member.user)]));
  const handles = new Map(teams.map((team) => [team.id, team.handle]));
  return {
    ...settings,
    owner: nameOf(owner),
    members: members.map((member) => ({
      id: member.userId, name: member.user.name, username: member.user.username, email: member.user.email, role: member.role, joinedAt: member.createdAt,
      ...(member.role === "GUEST" ? { accessEndsAt: member.guestExpiresAt } : {}),
      teams: teams.flatMap((team) => {
        const membership = team.members.find((row) => row.userId === member.userId);
        return membership ? [{ handle: team.handle, lead: membership.isLead }] : [];
      }),
    })),
    teams: teams.map(({ members: people, ...team }) => ({ ...team, members: people.map((row) => ({ id: row.userId, name: labels.get(row.userId) ?? FORMER, lead: row.isLead })) })),
    permissions: {
      // With no policy row a capability keeps its default.
      lowestRoles: CAPABILITIES.map(({ key, defaultLowest }) => ({ capability: key, lowestRole: capabilityPolicies.find((row) => row.capability === key)?.lowestRole ?? defaultLowest })),
      grants: capabilityGrants.map((grant) => ({
        capability: grant.capability, scope: grant.scope, createdAt: grant.createdAt,
        ...(grant.teamId ? { team: handles.get(grant.teamId) ?? grant.teamId } : { person: { id: grant.userId, name: labels.get(grant.userId ?? "") ?? FORMER } }),
      })),
    },
  };
}

const refSelect = { id: true, number: true, question: true, deletedAt: true } as const;
type Ref = { id: string; number: number | null; question: string; deletedAt: Date | null };
const refOf = (ref: Ref) => (ref.deletedAt ? null : { id: ref.id, number: ref.number, question: ref.question });

const decisionSelect = {
  id: true, number: true, question: true, outcome: true, rationale: true, alternatives: true, followUp: true, status: true, type: true,
  templateFields: true, optionsMatrix: true, confidence: true, reversibility: true, reviewRule: true, requiredApprovals: true, version: true,
  createdByLabel: true, createdVia: true, createdAt: true, updatedAt: true, decidedAt: true, supersededAt: true, deliveredAt: true, reopenedAt: true,
  finalizedAuthority: true, revisitAt: true, outcomeReviewAt: true, aiAssisted: true,
  sourceDiscussionId: true, sourceDiscussionTitle: true, sourceQuote: true, sourcePageId: true, sourceConversationId: true,
  owner: person,
  team: { select: { handle: true } },
  assumptions: { orderBy: { position: "asc" }, select: { text: true, state: true, note: true, checkedAt: true } },
  reviews: { orderBy: { createdAt: "asc" }, select: { reviewerLabel: true, requestedByLabel: true, state: true, note: true, respondedVersion: true, respondedAt: true, createdAt: true } },
  dissents: { orderBy: { createdAt: "asc" }, select: { authorLabel: true, body: true, withdrawnAt: true, createdAt: true } },
  revisits: { orderBy: { createdAt: "asc" }, select: { actorLabel: true, dueAt: true, nextAt: true, choice: true, assumptions: true, createdAt: true } },
  outcomes: { orderBy: { createdAt: "asc" }, select: { actorLabel: true, result: true, learning: true, nextStep: true, nextAt: true, createdAt: true } },
  reopenings: { orderBy: { openedAt: "asc" }, select: { cause: true, openedAt: true, closedAt: true, outcome: true, closedByLabel: true, reason: true } },
  revisions: {
    orderBy: { version: "asc" },
    select: {
      version: true, action: true, actorLabel: true, reason: true, overrideReason: true, fileNames: true, question: true, outcome: true, rationale: true,
      alternatives: true, followUp: true, status: true, type: true, templateFields: true, optionsMatrix: true, confidence: true, reversibility: true,
      ownerLabel: true, assumptions: true, revisitAt: true, outcomeReviewAt: true, createdAt: true,
    },
  },
  predecessorLink: { select: { reason: true, authorizedByLabel: true, createdAt: true, previousDecision: { select: refSelect } } },
  replacementLink: { select: { reason: true, authorizedByLabel: true, createdAt: true, replacementDecision: { select: refSelect } } },
  linksFrom: { orderBy: { createdAt: "asc" }, select: { type: true, createdByLabel: true, createdAt: true, to: { select: refSelect } } },
  linksTo: { orderBy: { createdAt: "asc" }, select: { type: true, createdByLabel: true, createdAt: true, from: { select: refSelect } } },
  tasks: { orderBy: { number: "asc" }, select: { number: true, title: true, status: true } },
  projects: { select: { project: { select: { id: true, name: true } } } },
  githubLinks: { orderBy: { createdAt: "asc" }, select: { kind: true, repoFullName: true, number: true, sha: true, title: true, url: true, state: true } },
  attachments: { orderBy: { position: "asc" }, select: { fileName: true, size: true } },
} satisfies Prisma.DecisionSelect;
type DecisionRow = Prisma.DecisionGetPayload<{ select: typeof decisionSelect }>;

// Where decisions came from, by name only while the whole workspace can read
// it: a page or channel made private since is not named here (NFR-2).
async function decisionSources(workspaceId: string, rows: readonly DecisionRow[]) {
  const pageIds = rows.flatMap((row) => row.sourcePageId ?? []);
  const conversationIds = rows.flatMap((row) => row.sourceConversationId ?? []);
  const [pages, conversations] = await Promise.all([
    pageIds.length ? prisma.page.findMany({ where: { workspaceId, id: { in: pageIds }, access: { not: "PRIVATE" }, OR: [{ databaseId: null }, { database: { access: { not: "PRIVATE" } } }] }, select: { id: true } }) : [],
    conversationIds.length ? prisma.conversation.findMany({ where: { workspaceId, id: { in: conversationIds } }, select: { id: true, kind: true } }) : [],
  ]);
  const openPages = new Set(pages.map((page) => page.id));
  const openConversations = new Set(conversations.filter((row) => !isPrivateConversation(row.kind)).map((row) => row.id));
  return (row: DecisionRow) => {
    if (row.sourcePageId) return openPages.has(row.sourcePageId) ? { kind: "page", id: row.sourcePageId, title: row.sourceDiscussionTitle } : { kind: "page", title: "A private page" };
    if (row.sourceConversationId) return openConversations.has(row.sourceConversationId) ? { kind: "conversation", id: row.sourceConversationId, title: row.sourceDiscussionTitle } : { kind: "conversation", title: "A private conversation" };
    return { kind: "discussion", id: row.sourceDiscussionId, title: row.sourceDiscussionTitle };
  };
}

function decisionRecord(row: DecisionRow, source: object, taskKey: (number: number) => string, teams: AuthorityTeams) {
  const {
    sourceDiscussionId, sourceDiscussionTitle, sourcePageId, sourceConversationId, sourceQuote, owner, team, attachments, tasks, projects,
    predecessorLink, replacementLink, linksFrom, linksTo, createdByLabel, finalizedAuthority, ...record
  } = row;
  void [sourceDiscussionId, sourceDiscussionTitle, sourcePageId, sourceConversationId];
  return {
    ...record,
    proposedBy: createdByLabel,
    owner: nameOf(owner),
    team: team?.handle ?? null,
    finalizedAuthority,
    finalizedAs: finalizedAuthority ? authorityLabel(finalizedAuthority, teams) : null,
    source: { ...source, quote: sourceQuote },
    replaces: predecessorLink ? { reason: predecessorLink.reason, by: predecessorLink.authorizedByLabel, at: predecessorLink.createdAt, decision: refOf(predecessorLink.previousDecision) } : null,
    replacedBy: replacementLink ? { reason: replacementLink.reason, by: replacementLink.authorizedByLabel, at: replacementLink.createdAt, decision: refOf(replacementLink.replacementDecision) } : null,
    links: [
      ...linksFrom.map((link) => ({ type: link.type, direction: "from", by: link.createdByLabel, at: link.createdAt, decision: refOf(link.to) })),
      ...linksTo.map((link) => ({ type: link.type, direction: "to", by: link.createdByLabel, at: link.createdAt, decision: refOf(link.from) })),
    ].filter((link) => link.decision),
    tasks: tasks.map((task) => ({ key: taskKey(task.number), title: task.title, status: task.status })),
    projects: projects.map((row) => row.project),
    files: attachments,
  };
}

const DECISION_COLUMNS = ["number", "question", "status", "type", "outcome", "owner", "team", "proposed by", "created", "decided", "finalized as", "replaced by", "revisit", "file"];

async function* decisionFiles(workspaceId: string, taskKey: (number: number) => string): AsyncGenerator<ExportEntry> {
  const teams = await prisma.team.findMany({ where: { workspaceId }, select: { id: true, name: true } });
  const lines: string[][] = [];
  const batches = paged(DECISIONS_AT_ONCE, (after) => prisma.decision.findMany({
    where: { workspaceId, deletedAt: null, ...(after ? { id: { gt: after } } : {}) }, select: decisionSelect, orderBy: { id: "asc" }, take: DECISIONS_AT_ONCE,
  }));
  for await (const rows of batches) {
    const sourceOf = await decisionSources(workspaceId, rows);
    for (const row of rows) {
      // The number (or the id, for a record without one) keeps names unique.
      const path = `decisions/${[row.number ?? row.id, slugOf(row.question)].filter(Boolean).join("-")}.json`;
      const record = decisionRecord(row, sourceOf(row), taskKey, teams);
      lines.push([
        String(row.number ?? ""), row.question, row.status, row.type, row.outcome ?? "", record.owner ?? "", record.team ?? "", row.createdByLabel,
        time(row.createdAt), time(row.decidedAt), record.finalizedAs ?? "", String(record.replacedBy?.decision?.number ?? ""), day(row.revisitAt), path,
      ]);
      yield { path, body: json(record) };
    }
  }
  lines.sort((a, b) => Number(a[0]) - Number(b[0]));
  yield { path: "decisions/decisions.csv", body: toCsv([DECISION_COLUMNS, ...lines]) };
}

// Counts only: who voted for what stays in Commons, as for an anonymous poll.
const pollSelect = { question: true, multiple: true, closedAt: true, options: { orderBy: { position: "asc" }, select: { label: true, _count: { select: { votes: true } } } } } satisfies Prisma.PollSelect;
type PollRow = Prisma.PollGetPayload<{ select: typeof pollSelect }>;
const pollOf = (poll: PollRow | null) => (poll ? { question: poll.question, multiple: poll.multiple, closedAt: poll.closedAt, options: poll.options.map((option) => ({ label: option.label, votes: option._count.votes })) } : undefined);
const filesOf = (files: { fileName: string; size: number }[]) => (files.length ? files : undefined);
const fileSelect = { orderBy: { position: "asc" }, select: { fileName: true, size: true } } satisfies Prisma.Discussion$attachmentsArgs;

async function* discussionFiles(workspaceId: string): AsyncGenerator<ExportEntry> {
  const batches = paged(DECISIONS_AT_ONCE, (after) => prisma.discussion.findMany({
    where: { workspaceId, ...(after ? { id: { gt: after } } : {}) },
    select: {
      id: true, title: true, body: true, createdAt: true, updatedAt: true, editCount: true, createdVia: true, author: person, attachments: fileSelect,
      comments: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, parentCommentId: true, body: true, createdAt: true, editCount: true, pinnedAt: true, createdVia: true, author: person, poll: { select: pollSelect }, attachments: fileSelect },
      },
    },
    orderBy: { id: "asc" },
    take: DECISIONS_AT_ONCE,
  }));
  for await (const rows of batches) {
    for (const { author, attachments, comments, editCount, ...row } of rows) {
      const body = json({
        ...row, author: nameOf(author), edited: editCount > 0, files: filesOf(attachments),
        replies: comments.map((comment) => ({
          id: comment.id, inReplyTo: comment.parentCommentId, author: nameOf(comment.author), body: comment.body, createdAt: comment.createdAt, createdVia: comment.createdVia,
          edited: comment.editCount > 0, pinned: Boolean(comment.pinnedAt), poll: pollOf(comment.poll), files: filesOf(comment.attachments),
        })),
      });
      yield { path: `discussions/${[slugOf(row.title), row.id].filter(Boolean).join("-")}.json`, body };
    }
  }
}

// One line a message, oldest first. Each page checks that the channel is
// still public, so one made private while it is read stops there.
async function* channelLines(workspaceId: string, conversationId: string): AsyncGenerator<string> {
  for (let last: { createdAt: Date; id: string } | undefined; ;) {
    const rows = await prisma.message.findMany({
      where: {
        workspaceId, conversationId, deletedAt: null, conversation: { kind: "PUBLIC_CHANNEL" },
        ...(last ? { OR: [{ createdAt: { gt: last.createdAt } }, { createdAt: last.createdAt, id: { gt: last.id } }] } : {}),
      },
      select: { id: true, createdAt: true, kind: true, body: true, authorLabel: true, author: person, metadata: true, replyToId: true, editedAt: true, poll: { select: pollSelect }, attachments: fileSelect },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: EXPORT_PAGE_SIZE,
    });
    yield rows.map((row) => `${JSON.stringify({
      id: row.id, at: row.createdAt, author: nameOf(row.author) ?? row.authorLabel, kind: row.kind, body: row.body,
      // What a system line says happened ("joined", "topic").
      ...(row.kind === "SYSTEM" ? { action: (row.metadata as { action?: unknown } | null)?.action ?? null } : {}),
      inReplyTo: row.replyToId ?? undefined, editedAt: row.editedAt ?? undefined, poll: pollOf(row.poll), files: filesOf(row.attachments),
    })}\n`).join("");
    if (rows.length < EXPORT_PAGE_SIZE) return;
    last = rows[rows.length - 1]!;
  }
}

const TASK_COLUMNS = ["key", "title", "description", "status", "priority", "estimate", "assignee", "team", "project", "cycle", "decision", "due", "created by", "created", "started", "completed", "canceled"];

async function* taskLines(workspaceId: string, taskKey: (number: number) => string): AsyncGenerator<string> {
  yield toCsv([TASK_COLUMNS]);
  const batches = paged(EXPORT_PAGE_SIZE, (after) => prisma.task.findMany({
    where: { workspaceId, ...(after ? { id: { gt: after } } : {}) },
    select: {
      id: true, number: true, title: true, description: true, status: true, priority: true, estimate: true, dueOn: true, createdByLabel: true,
      createdAt: true, startedAt: true, completedAt: true, canceledAt: true,
      assignee: person, team: { select: { handle: true } }, project: { select: { name: true } }, cycle: { select: { number: true } },
      decision: { select: { number: true, deletedAt: true } },
    },
    orderBy: { id: "asc" },
    take: EXPORT_PAGE_SIZE,
  }));
  // Where a task came from is left out: the message or page may be private.
  for await (const rows of batches) yield toCsv(rows.map((task) => [
    taskKey(task.number), task.title, task.description, task.status, task.priority, String(task.estimate ?? ""), nameOf(task.assignee) ?? "", task.team?.handle ?? "",
    task.project?.name ?? "", String(task.cycle?.number ?? ""), task.decision && !task.decision.deletedAt ? String(task.decision.number ?? "") : "",
    day(task.dueOn), task.createdByLabel, time(task.createdAt), time(task.startedAt), time(task.completedAt), time(task.canceledAt),
  ]));
}

async function projectsFile(workspaceId: string) {
  const projects = await prisma.project.findMany({
    where: { workspaceId },
    select: {
      id: true, name: true, icon: true, description: true, status: true, targetDate: true, startedAt: true, completedAt: true, createdByLabel: true, createdAt: true,
      lead: person, decisions: { where: { decision: { deletedAt: null } }, select: { decision: { select: { id: true, number: true, question: true } } } }, _count: { select: { tasks: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return projects.map(({ lead, decisions, _count, ...project }) => ({ ...project, lead: nameOf(lead), tasks: _count.tasks, decisions: decisions.map((row) => row.decision) }));
}

const readme = (workspace: { name: string; slug: string; auditRetentionDays: number }, generatedAt: Date) => `# ${workspace.name}

An export of the Commons workspace "${workspace.name}" (${workspace.slug}), made ${generatedAt.toISOString()} (UTC).

## What is here

- \`workspace.json\`: settings, members with their emails, roles and teams, teams, and who may do what.
- \`decisions/\`: one JSON file per decision with its full record (reviews, disagreement, revisions, outcomes, links and the authority it was finalized with), and \`decisions.csv\` with one line each.
- \`discussions/\`: one JSON file per discussion with its replies.
- \`channels/\`: the messages of each public channel, one JSON object a line, oldest first.
- \`pages/\`: pages as Markdown, in the same tree as in Commons.
- \`databases/\`: each database as CSV.
- \`tasks.csv\` and \`projects.json\`: tasks and projects.
- \`audit.csv\`: the audit log of the last ${workspace.auditRetentionDays} days, newest first, up to ${AUDIT_BACKGROUND_EXPORT_MAX.toLocaleString("en")} entries.

## What was left out

- Private channels, direct messages and group messages.
- Private pages and databases, and links to them.
- Pages in the trash, and deleted messages and decisions.
- Uploaded files: they are listed by name and size where they were attached.
- Poll votes by person: options have their counts.
- Tokens, passwords, and single sign-on and webhook secrets.

Times are in UTC. Text is UTF-8.
`;

// Every file of a workspace export, in the order it is written.
export async function* workspaceExportFiles(workspaceId: string, { now, origin }: { now: Date; origin: string }): AsyncGenerator<ExportEntry> {
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, slug: true, taskPrefix: true, auditRetentionDays: true } });
  const taskKey = (number: number) => formatKey(workspace.taskPrefix ?? proposePrefix(workspace.name), number);

  yield { path: "README.md", body: readme(workspace, now) };
  yield { path: "workspace.json", body: json(await workspaceFile(workspaceId)) };
  yield* decisionFiles(workspaceId, taskKey);
  yield* discussionFiles(workspaceId);
  const channels = await prisma.conversation.findMany({ where: { workspaceId, kind: "PUBLIC_CHANNEL" }, select: { id: true, name: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  for (const channel of channels) yield { path: `channels/${channel.name ?? channel.id}.jsonl`, body: channelLines(workspaceId, channel.id) };
  for await (const file of workspacePageFiles(workspaceId, origin)) yield { path: `${file.kind === "database" ? "databases" : "pages"}/${file.path}`, body: file.body };
  yield { path: "tasks.csv", body: taskLines(workspaceId, taskKey) };
  yield { path: "projects.json", body: json(await projectsFile(workspaceId)) };
  const from = new Date(now.getTime() - workspace.auditRetentionDays * DAY_MS);
  yield { path: "audit.csv", body: auditFile(workspaceId, { filters: { from }, format: "csv", until: now }) };
}
