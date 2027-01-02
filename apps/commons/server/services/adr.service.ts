import { TRPCError } from "@trpc/server";
import { strToU8, Zip, ZipDeflate } from "fflate";

import {
  ADR_BRANCH,
  ADR_DEFAULT_PATH,
  ADR_MAX_FILES,
  ADR_PULL_TITLE,
  adrOptionsSchema,
  type AdrOptions,
  type AdrPreview,
  type AdrPublishInput,
  type AdrPublishResult,
  type AdrPublishStatus,
  type AdrPublishTarget,
} from "@repo/validators/adr";
import { DECISION_LINK_LABELS } from "@repo/validators/decision-link";
import type { DecisionType } from "@repo/validators/decision";
import type { Prisma } from "../../app/generated/prisma/client";

import { readMatrix } from "../../lib/options-matrix";
import { adrFileName, renderAdr, renderAdrIndex, type AdrDecision, type AdrIndexEntry, type AdrRef } from "../../lib/work/adr";
import { formatKey, proposePrefix } from "../../lib/work/keys";
import { githubRefLabel } from "../../lib/work/github-urls";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { getGitHubClient } from "../github/client";
import { emitLive } from "../live/publish";
import { isPrivateConversation } from "./conversation.access";
import { actorLabel, readTemplateFields } from "./decision-record";
import { requireManager, requireWorkMember } from "../work/work.access";
import { hasFullMember } from "../enterprise/membership";

// ADR export (work FRD, F16, FR-71 to FR-75; TDD, ADR export): one decision
// as Markdown, a streamed zip of many, and the same files published to a
// repository as one pull request. Any member downloads; only a manager
// publishes. Decisions are readable by the whole workspace, so the files
// carry what any member sees; a private page or conversation lends only its
// generic title (NFR-14), and names appear only when asked for.

const BATCH = 100;
// Publishing waits this long after the last publish of the workspace (FR-75).
export const ADR_PUBLISH_INTERVAL_MS = 60_000;
const NOT_SET_UP = "GitHub isn't set up on this server yet.";
const REPO_NOT_FOUND = "That repository isn't connected to this workspace.";

export const adrPermissionMessage = (repo: string) => `The Commons GitHub App needs Contents and Pull requests write access to ${repo}. Change it in Manage on GitHub.`;

const refSelect = { id: true, number: true, question: true, deletedAt: true } as const;

const adrSelect = {
  id: true,
  workspaceId: true,
  number: true,
  question: true,
  outcome: true,
  status: true,
  type: true,
  createdAt: true,
  decidedAt: true,
  supersededAt: true,
  rationale: true,
  alternatives: true,
  followUp: true,
  templateFields: true,
  optionsMatrix: true,
  confidence: true,
  reversibility: true,
  sourceDiscussionId: true,
  sourceWorkspaceId: true,
  sourceDiscussionTitle: true,
  sourceConversationId: true,
  sourcePageId: true,
  owner: { select: { name: true, username: true } },
  reviews: { where: { state: { in: ["APPROVED", "DISAGREE_COMMIT"] } }, orderBy: { respondedAt: "asc" }, select: { reviewerLabel: true } },
  assumptions: { orderBy: { position: "asc" }, select: { text: true, state: true, note: true } },
  dissents: { where: { withdrawnAt: null }, orderBy: { createdAt: "asc" }, select: { authorLabel: true, body: true } },
  predecessorLink: { select: { previousDecision: { select: refSelect } } },
  replacementLink: { select: { replacementDecision: { select: refSelect } } },
  linksFrom: { orderBy: { createdAt: "asc" }, select: { type: true, to: { select: refSelect } } },
  linksTo: { orderBy: { createdAt: "asc" }, select: { type: true, from: { select: refSelect } } },
  tasks: { orderBy: { number: "asc" }, select: { number: true, title: true, status: true, githubLinks: { where: { kind: "PULL_REQUEST" }, select: pullSelect() } } },
  githubLinks: { where: { kind: "PULL_REQUEST" }, select: pullSelect() },
} satisfies Prisma.DecisionSelect;

function pullSelect() {
  return { repoFullName: true, number: true, sha: true, title: true, url: true, state: true } as const;
}

type Row = Prisma.DecisionGetPayload<{ select: typeof adrSelect }>;
type RefRow = { id: string; number: number | null; question: string; deletedAt: Date | null };

export type AdrFilter = AdrOptions;

const ref = (row: RefRow | null | undefined): AdrRef | null => (row && !row.deletedAt && row.number ? { id: row.id, number: row.number, question: row.question } : null);

// What a decision's source may say outside Commons (NFR-14): a discussion by
// its title and link; a page or conversation by name only while the whole
// workspace can read it.
async function sourcesFor(rows: Row[], origin: string): Promise<Map<string, AdrDecision["source"]>> {
  const pageIds = [...new Set(rows.map((row) => row.sourcePageId).filter((id): id is string => Boolean(id)))];
  const conversationIds = [...new Set(rows.map((row) => row.sourceConversationId).filter((id): id is string => Boolean(id)))];
  const [pages, conversations] = await Promise.all([
    pageIds.length ? prisma.page.findMany({ where: { id: { in: pageIds } }, select: { id: true, access: true } }) : [],
    conversationIds.length ? prisma.conversation.findMany({ where: { id: { in: conversationIds } }, select: { id: true, kind: true } }) : [],
  ]);
  const openPages = new Set(pages.filter((page) => page.access === "WORKSPACE").map((page) => page.id));
  const publicConversations = new Set(conversations.filter((conversation) => !isPrivateConversation(conversation.kind)).map((conversation) => conversation.id));
  const base = origin.replace(/\/+$/, "");
  const sources = new Map<string, AdrDecision["source"]>();
  for (const row of rows) {
    if (row.sourcePageId) sources.set(row.id, { title: openPages.has(row.sourcePageId) ? row.sourceDiscussionTitle : "A private page", url: null });
    else if (row.sourceConversationId) sources.set(row.id, { title: publicConversations.has(row.sourceConversationId) ? row.sourceDiscussionTitle : "A private conversation", url: null });
    else if (row.sourceDiscussionId && row.sourceWorkspaceId === row.workspaceId) sources.set(row.id, { title: row.sourceDiscussionTitle, url: `${base}/workspace/${row.workspaceId}/discussions/${row.sourceDiscussionId}` });
    else if (row.sourceDiscussionTitle.trim()) sources.set(row.id, { title: row.sourceDiscussionTitle, url: null });
    else sources.set(row.id, null);
  }
  return sources;
}

async function prefixOf(workspaceId: string): Promise<string> {
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { taskPrefix: true, name: true } });
  return workspace.taskPrefix ?? proposePrefix(workspace.name);
}

function toAdr(row: Row, prefix: string, source: AdrDecision["source"]): AdrDecision {
  const owner = row.owner ? actorLabel(row.owner) : null;
  const deciders = [...new Set([owner, ...row.reviews.map((review) => review.reviewerLabel)].filter((name): name is string => Boolean(name?.trim())))];
  const pulls = new Map<string, AdrDecision["pulls"][number]>();
  for (const link of [...row.githubLinks, ...row.tasks.flatMap((task) => task.githubLinks)]) {
    if (!pulls.has(link.url)) pulls.set(link.url, { label: githubRefLabel(link), title: link.title, url: link.url, state: link.state });
  }
  const links: AdrDecision["links"] = [
    ...row.linksFrom.map((link) => ({ label: link.type === "RELATES_TO" ? "Relates to" : DECISION_LINK_LABELS[link.type].from, ref: ref(link.to) })),
    ...row.linksTo.map((link) => ({ label: link.type === "RELATES_TO" ? "Relates to" : DECISION_LINK_LABELS[link.type].to, ref: ref(link.from) })),
  ].filter((link): link is AdrDecision["links"][number] => link.ref !== null);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    number: row.number ?? 0,
    question: row.question,
    outcome: row.outcome,
    status: row.status,
    type: row.type as DecisionType,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    supersededAt: row.supersededAt,
    rationale: row.rationale,
    alternatives: row.alternatives,
    followUp: row.followUp,
    templateFields: readTemplateFields(row.templateFields),
    matrix: readMatrix(row.optionsMatrix),
    confidence: row.confidence,
    reversibility: row.reversibility,
    assumptions: row.assumptions,
    dissents: row.dissents,
    deciders,
    source,
    supersedes: ref(row.predecessorLink?.previousDecision),
    supersededBy: ref(row.replacementLink?.replacementDecision),
    links,
    tasks: row.tasks.map((task) => ({ key: formatKey(prefix, task.number), title: task.title, status: task.status })),
    pulls: [...pulls.values()],
  };
}

function filterWhere(workspaceId: string, filter: AdrFilter): Prisma.DecisionWhereInput {
  return {
    workspaceId,
    deletedAt: null,
    number: { not: null },
    status: { in: filter.statuses },
    ...(filter.types.length ? { type: { in: filter.types } } : {}),
  };
}

// Matching decisions in number order, BATCH at a time, at most ADR_MAX_FILES
// (TDD, ADR export: loadAdrDecisions).
export async function* loadAdrDecisions(workspaceId: string, filter: AdrFilter, origin: string): AsyncGenerator<AdrDecision[]> {
  const prefix = await prefixOf(workspaceId);
  let after = 0;
  let loaded = 0;
  while (loaded < ADR_MAX_FILES) {
    const rows = await prisma.decision.findMany({
      where: { ...filterWhere(workspaceId, filter), number: { gt: after } },
      orderBy: { number: "asc" },
      take: Math.min(BATCH, ADR_MAX_FILES - loaded),
      select: adrSelect,
    });
    if (!rows.length) return;
    const sources = await sourcesFor(rows, origin);
    yield rows.map((row) => toAdr(row, prefix, sources.get(row.id) ?? null));
    loaded += rows.length;
    after = rows[rows.length - 1]!.number ?? after;
    if (rows.length < BATCH) return;
  }
}

async function loadOne(workspaceId: string, decisionId: string, origin: string): Promise<AdrDecision> {
  const row = await prisma.decision.findFirst({ where: { id: decisionId, workspaceId, deletedAt: null }, select: adrSelect });
  if (!row || !row.number) throw new AppError("NOT_FOUND", "Decision not found.");
  const [sources, prefix] = await Promise.all([sourcesFor([row], origin), prefixOf(workspaceId)]);
  return toAdr(row, prefix, sources.get(row.id) ?? null);
}

// Ids of the matching decisions, for relative links between files exported together.
async function includedIds(workspaceId: string, filter: AdrFilter): Promise<Set<string>> {
  const rows = await prisma.decision.findMany({ where: filterWhere(workspaceId, filter), orderBy: { number: "asc" }, take: ADR_MAX_FILES, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

export type AdrFile = { name: string; content: string };

// Every file of an export, in memory (publishing; the zip streams instead).
async function exportFiles(workspaceId: string, filter: AdrFilter, origin: string): Promise<AdrFile[]> {
  const included = await includedIds(workspaceId, filter);
  const files: AdrFile[] = [];
  const index: AdrIndexEntry[] = [];
  for await (const batch of loadAdrDecisions(workspaceId, filter, origin)) {
    for (const decision of batch) {
      files.push({ name: adrFileName(decision.number, decision.question), content: renderAdr(decision, { names: filter.names, linkMode: "relative", origin, included }) });
      index.push(decision);
    }
  }
  files.push({ name: "README.md", content: renderAdrIndex(index) });
  return files;
}

// The zip's query string (app/api/workspaces/[workspaceId]/adr): types and
// statuses as comma lists, names=0 or 1.
export function adrFilterFromQuery(query: { types?: string; statuses?: string; names?: "0" | "1" }): AdrFilter {
  const list = (value?: string) => (value ? value.split(",").map((item) => item.trim()).filter(Boolean) : undefined);
  const parsed = adrOptionsSchema.safeParse({ types: list(query.types), statuses: list(query.statuses), names: query.names === undefined ? undefined : query.names === "1" });
  if (!parsed.success) throw new AppError("BAD_REQUEST", "Choose decision types and statuses from the list.");
  return parsed.data;
}

// Repositories of the workspace's connections the App can still reach.
async function connectedRepositories(workspaceId: string) {
  return prisma.gitHubRepository.findMany({
    where: { removedAt: null, installation: { suspendedAt: null, connections: { some: { workspaceId } } } },
    orderBy: { fullName: "asc" },
    select: { repoId: true, fullName: true, canWriteContents: true, defaultBranch: true, installation: { select: { id: true, installationId: true } } },
  });
}

export const adrService = {
  // One decision as Markdown (FR-72): the preview, and the download route.
  async file(userId: string, input: { workspaceId: string; decisionId: string; names: boolean; origin: string }): Promise<AdrPreview> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const decision = await loadOne(input.workspaceId, input.decisionId, input.origin);
    return { fileName: adrFileName(decision.number, decision.question), markdown: renderAdr(decision, { names: input.names, linkMode: "absolute", origin: input.origin }) };
  },

  // The download route knows only the decision: its workspace, for a member.
  async fileByDecision(userId: string, input: { decisionId: string; names: boolean; origin: string }): Promise<AdrPreview> {
    const decision = await prisma.decision.findFirst({ where: { id: input.decisionId, deletedAt: null, workspace: { members: hasFullMember(userId) } }, select: { workspaceId: true } });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    return this.file(userId, { ...input, workspaceId: decision.workspaceId });
  },

  // The zip (FR-73): adr/NNNN-slug.md per matching decision and adr/README.md,
  // compressed as it is read, BATCH decisions at a time. Membership is
  // checked before the first byte so a refusal is a plain status.
  async zip(userId: string, input: { workspaceId: string; filter: AdrFilter; origin: string }): Promise<{ fileName: string; stream: ReadableStream<Uint8Array> }> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const included = await includedIds(input.workspaceId, input.filter);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const zip = new Zip((error, chunk, final) => {
          if (error) {
            controller.error(error);
            return;
          }
          controller.enqueue(chunk);
          if (final) controller.close();
        });
        const add = (name: string, content: string) => {
          const file = new ZipDeflate(`adr/${name}`, { level: 6 });
          zip.add(file);
          file.push(strToU8(content), true);
        };
        void (async () => {
          const index: AdrIndexEntry[] = [];
          for await (const batch of loadAdrDecisions(input.workspaceId, input.filter, input.origin)) {
            for (const decision of batch) {
              add(adrFileName(decision.number, decision.question), renderAdr(decision, { names: input.filter.names, linkMode: "relative", origin: input.origin, included }));
              index.push(decision);
            }
          }
          add("README.md", renderAdrIndex(index));
          zip.end();
        })().catch((error: unknown) => {
          zip.terminate();
          controller.error(error);
        });
      },
    });
    return { fileName: "adr.zip", stream };
  },

  // Repositories a manager can publish to (F16.3), and why one can't take it.
  async publishTargets(userId: string, input: { workspaceId: string }): Promise<AdrPublishTarget[]> {
    await requireManager(prisma, userId, input.workspaceId, "Only a workspace owner or admin can publish ADRs.");
    const repositories = await connectedRepositories(input.workspaceId);
    return repositories.map((repo) => ({
      repoId: repo.repoId.toString(),
      fullName: repo.fullName,
      canWrite: repo.canWriteContents,
      missing: repo.canWriteContents ? null : adrPermissionMessage(repo.fullName),
    }));
  },

  // The last publish (F16.3): repository, folder and pull request.
  async publishStatus(userId: string, input: { workspaceId: string }): Promise<AdrPublishStatus> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const connections = await prisma.gitHubConnection.findMany({
      where: { workspaceId: input.workspaceId },
      orderBy: [{ adrPublishedAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
      select: { adrRepoId: true, adrPath: true, adrPullUrl: true, adrPublishedAt: true },
    });
    const last = connections[0];
    return {
      connected: connections.length > 0,
      repoId: last?.adrRepoId?.toString() ?? null,
      path: last?.adrPath ?? ADR_DEFAULT_PATH,
      pullUrl: last?.adrPullUrl ?? null,
      publishedAt: last?.adrPublishedAt ?? null,
    };
  },

  // Publish to GitHub (FR-75): the export with names off by default, as one
  // commit on commons/adrs and one open pull request. One run at a time per
  // workspace (a transaction-scoped advisory lock) and at most once a minute.
  async publish(userId: string, input: AdrPublishInput & { origin: string }): Promise<AdrPublishResult> {
    await requireManager(prisma, userId, input.workspaceId, "Only a workspace owner or admin can publish ADRs.");
    const client = getGitHubClient();
    if (!client) throw new AppError("SERVICE_UNAVAILABLE", NOT_SET_UP);
    const repo = (await connectedRepositories(input.workspaceId)).find((candidate) => candidate.repoId.toString() === input.repoId);
    if (!repo) throw new AppError("NOT_FOUND", REPO_NOT_FOUND);
    if (!repo.canWriteContents) throw new AppError("FORBIDDEN", adrPermissionMessage(repo.fullName));
    const connection = await prisma.gitHubConnection.findUniqueOrThrow({
      where: { workspaceId_installationRef: { workspaceId: input.workspaceId, installationRef: repo.installation.id } },
      select: { id: true },
    });
    const filter: AdrFilter = { ...adrOptionsSchema.parse({}), names: input.names };

    const result = await prisma.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${`adr-publish:${input.workspaceId}`})) AS "locked"`;
      if (!lock?.locked) throw new AppError("CONFLICT", "ADRs are being published already. Try again in a minute.");
      const recent = await tx.gitHubConnection.findFirst({
        where: { workspaceId: input.workspaceId, adrPublishedAt: { gt: new Date(Date.now() - ADR_PUBLISH_INTERVAL_MS) } },
        select: { id: true },
      });
      if (recent) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "ADRs were published less than a minute ago. Try again in a minute." });

      const files = await exportFiles(input.workspaceId, filter, input.origin);
      const decisions = files.length - 1;
      let published;
      try {
        published = await client.publishFiles(Number(repo.installation.installationId), repo.fullName, {
          branch: ADR_BRANCH,
          base: repo.defaultBranch ?? "",
          path: input.path,
          files,
          message: `Update architecture decision records from Commons\n\n${decisions} ${decisions === 1 ? "decision" : "decisions"} exported to ${input.path}.`,
          title: ADR_PULL_TITLE,
          body: [
            `Commons exported ${decisions} ${decisions === 1 ? "decision" : "decisions"} as architecture decision records in \`${input.path}\`.`,
            "",
            "Each file is one decision, numbered as in Commons. Files outside this folder are not changed.",
            input.names ? "" : "People's names are left out.",
          ].join("\n").trim(),
        });
      } catch (error) {
        if (error instanceof AppError && error.code === "FORBIDDEN") throw new AppError("FORBIDDEN", adrPermissionMessage(repo.fullName));
        throw error;
      }
      await tx.gitHubConnection.update({
        where: { id: connection.id },
        data: { adrRepoId: repo.repoId, adrPath: input.path, adrPullUrl: published.pullUrl, adrPublishedAt: new Date() },
      });
      return { pullUrl: published.pullUrl, files: files.length, createdPull: published.createdPull };
    }, { timeout: 120_000, maxWait: 10_000 });

    emitLive({ k: "github.changed", w: input.workspaceId, by: userId });
    return result;
  },

  // "decision 7" in Cmd-K (FR-71): the decision with that number, for a member.
  async byNumber(userId: string, input: { workspaceId: string; number: number }): Promise<{ decisionId: string }> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const decision = await prisma.decision.findFirst({ where: { workspaceId: input.workspaceId, number: input.number, deletedAt: null }, select: { id: true } });
    if (!decision) throw new AppError("NOT_FOUND", `Decision ${input.number} not found. It may have been deleted.`);
    return { decisionId: decision.id };
  },
};

