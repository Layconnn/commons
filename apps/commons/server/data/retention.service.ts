import type { ConversationKind } from "../../app/generated/prisma/client";
import { Prisma } from "../../app/generated/prisma/client";
import { RETENTION_BATCH, RETENTION_NOTICE_DAYS } from "../../lib/enterprise/limits";
import { isShorter, pendingStart, retentionLabel, type AuditRetentionDays, type MessageRetentionDays } from "../../lib/enterprise/retention";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { emitConversation } from "../realtime/audience";
import { startOfUtcDay } from "../services/decision-record";
import type { Client } from "../services/session.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";

// Message and audit retention (H7 TDD, Data retention; FRD FR-70 to FR-73).
// The owner chooses how long messages are kept; once a UTC day the sweep
// deletes older ones. It deletes messages and what hangs from them, nothing
// else: decisions, discussions, pages, tasks and activity are the record.
// Admin events past their own period are pruned by the sweep itself
// (pruneEnterprise).

type Db = Prisma.TransactionClient;
type Context = { requestId: string; client?: (Pick<Client, "device"> & { ip: string | null }) | null };

const DAY_MS = 24 * 60 * 60 * 1000;
// A batch deletes up to 500 messages with everything on them.
const BATCH_TIMEOUT_MS = 20_000;

// Messages retention never deletes (FR-71): one a decision was promoted from,
// or whose poll became a decision, and the messages it replies to, up to the
// start of its thread. Unsent scheduled messages are not messages yet
// (ScheduledMessage), so they are never read here.
const keptMessages = (workspaceId: string) => Prisma.sql`
  WITH RECURSIVE kept AS (
    SELECT m."id", m."replyToId" FROM "Message" m
    WHERE m."id" IN (
      SELECT d."sourceMessageId" FROM "Decision" d WHERE d."workspaceId" = ${workspaceId} AND d."sourceMessageId" IS NOT NULL
      UNION ALL
      SELECT p."messageId" FROM "Decision" d JOIN "Poll" p ON p."id" = d."sourcePollId" WHERE d."workspaceId" = ${workspaceId} AND p."messageId" IS NOT NULL
    )
    UNION
    SELECT root."id", root."replyToId" FROM "Message" root JOIN kept ON root."id" = kept."replyToId"
  )
  SELECT "id" FROM kept`;

async function wouldDelete(db: Db, workspaceId: string, cutoff: Date): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT m."id" FROM "Conversation" c JOIN "Message" m ON m."conversationId" = c."id"
    WHERE c."workspaceId" = ${workspaceId} AND m."createdAt" < ${cutoff} AND m."id" NOT IN (${keptMessages(workspaceId)})
    LIMIT 1`;
  return rows.length > 0;
}

// When a new period may first delete (FR-70): 7 days from now when it would
// delete messages that are safe today, otherwise at once (null).
async function startFor(db: Db, workspaceId: string, days: number | null, current: { messageRetentionDays: number | null; retentionStartsAt: Date | null }, now: Date): Promise<Date | null> {
  if (days === null) return null;
  const pending = pendingStart(current, now);
  if (!isShorter(days, current.messageRetentionDays)) {
    // Longer than a period still in its notice: the same notice covers it.
    return pending;
  }
  return await wouldDelete(db, workspaceId, new Date(now.getTime() - days * DAY_MS)) ? new Date(now.getTime() + RETENTION_NOTICE_DAYS * DAY_MS) : null;
}

const lockWorkspace = (tx: Db, workspaceId: string) => tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;

export const retentionService = {
  async setMessageRetention(userId: string, input: { workspaceId: string; days: MessageRetentionDays | null }, context: Context, now = new Date()): Promise<void> {
    const { workspaceId, days } = input;
    await requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    await prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const current = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, messageRetentionDays: true, retentionStartsAt: true } });
      if (current.messageRetentionDays === days) return;
      const retentionStartsAt = await startFor(tx, workspaceId, days, current, now);
      await tx.workspace.update({ where: { id: workspaceId }, data: { messageRetentionDays: days, retentionStartsAt } });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: "USER", userId },
        action: "RETENTION_CHANGED",
        target: { type: "WORKSPACE", id: workspaceId, label: current.name },
        details: { kind: "messages", label: retentionLabel(days), days, previousDays: current.messageRetentionDays, startsAt: retentionStartsAt?.toISOString() ?? null },
        client: context.client,
      });
      emitLive({ k: "data.changed", w: workspaceId, by: userId });
    });
  },

  async setAuditRetention(userId: string, input: { workspaceId: string; days: AuditRetentionDays }, context: Context): Promise<void> {
    const { workspaceId, days } = input;
    await requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    await prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const current = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, auditRetentionDays: true } });
      if (current.auditRetentionDays === days) return;
      await tx.workspace.update({ where: { id: workspaceId }, data: { auditRetentionDays: days } });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: "USER", userId },
        action: "RETENTION_CHANGED",
        target: { type: "WORKSPACE", id: workspaceId, label: current.name },
        details: { kind: "audit", label: retentionLabel(days), days, previousDays: current.auditRetentionDays },
        client: context.client,
      });
      emitLive({ k: "data.changed", w: workspaceId, by: userId });
    });
  },
};

// What a run deleted, by kind (FR-71).
export type RetentionCounts = { messages: number; reactions: number; revisions: number; mentions: number; polls: number; files: number };
const noCounts = (): RetentionCounts => ({ messages: 0, reactions: 0, revisions: 0, mentions: 0, polls: 0, files: 0 });

type Due = { id: string; name: string; messageRetentionDays: number };
type Conversation = { id: string; kind: ConversationKind };

// One batch of a conversation's old messages, oldest first. The rows are
// locked before they are checked again, so a decision being promoted from
// one right now keeps it; and a period changed since stops the run.
async function deleteBatch(workspace: Due, conversationId: string, cutoff: Date, now: Date, counts: RetentionCounts): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT m."id" FROM "Message" m
      WHERE m."conversationId" = ${conversationId} AND m."createdAt" < ${cutoff} AND m."id" NOT IN (${keptMessages(workspace.id)})
        AND EXISTS (
          SELECT 1 FROM "Workspace" w WHERE w."id" = ${workspace.id} AND w."messageRetentionDays" = ${workspace.messageRetentionDays}
            AND (w."retentionStartsAt" IS NULL OR w."retentionStartsAt" <= ${now})
        )
      ORDER BY m."createdAt", m."id" LIMIT ${RETENTION_BATCH}
      FOR UPDATE OF m SKIP LOCKED`;
    if (!locked.length) return 0;
    const ids = (await tx.$queryRaw<{ id: string }[]>`
      SELECT m."id" FROM "Message" m WHERE m."id" = ANY(${locked.map((row) => row.id)}) AND m."id" NOT IN (${keptMessages(workspace.id)})`).map((row) => row.id);
    const on = { where: { messageId: { in: ids } } };
    const removed = {
      reactions: await tx.reaction.count(on),
      revisions: await tx.messageRevision.count(on),
      mentions: await tx.messageMention.count(on),
      polls: await tx.poll.count(on),
      files: await tx.attachment.count(on),
    };
    // Everything on a message goes with it, a poll with its votes whether or
    // not it had closed. The DeletedFile trigger queues its files.
    const { count } = await tx.message.deleteMany({ where: { id: { in: ids } } });
    counts.messages += count;
    for (const key of ["reactions", "revisions", "mentions", "polls", "files"] as const) counts[key] += removed[key];
    // Only when its newest message was old too: one sent meanwhile already set a later time.
    await tx.$executeRaw`
      UPDATE "Conversation" c SET "lastMessageAt" = (SELECT max(m."createdAt") FROM "Message" m WHERE m."conversationId" = c."id")
      WHERE c."id" = ${conversationId} AND c."lastMessageAt" < ${cutoff}`;
    return locked.length;
  }, { timeout: BATCH_TIMEOUT_MS });
}

// One workspace's run. Returns false when time ran out with messages left.
async function runWorkspace(workspace: Due, now: Date, deadline: number): Promise<{ deleted: number; done: boolean }> {
  const cutoff = new Date(now.getTime() - workspace.messageRetentionDays * DAY_MS);
  const counts = noCounts();
  let done = true;
  const conversations = await prisma.$queryRaw<Conversation[]>`
    SELECT c."id", c."kind"::text AS "kind" FROM "Conversation" c
    WHERE c."workspaceId" = ${workspace.id} AND EXISTS (SELECT 1 FROM "Message" m WHERE m."conversationId" = c."id" AND m."createdAt" < ${cutoff})`;
  try {
    for (const conversation of conversations) {
      const before = counts.messages;
      for (;;) {
        if (Date.now() >= deadline) { done = false; break; }
        if (await deleteBatch(workspace, conversation.id, cutoff, now, counts) < RETENTION_BATCH) break;
      }
      // Without `by`: open conversations drop the messages that are gone.
      if (counts.messages > before) await emitConversation({ id: conversation.id, workspaceId: workspace.id, kind: conversation.kind }, { k: "conversation.changed" }, prismaTx);
      if (!done) break;
    }
  } finally {
    // What was deleted is recorded even when a later batch failed.
    if (counts.messages) await prisma.$transaction((tx) => recordAudit(tx, {
      workspaceId: workspace.id,
      actor: "system",
      action: "RETENTION_RUN",
      target: { type: "WORKSPACE", id: workspace.id, label: workspace.name },
      details: { days: workspace.messageRetentionDays, before: cutoff.toISOString(), deleted: counts },
    }));
  }
  if (done) {
    await prisma.workspace.updateMany({ where: { id: workspace.id, messageRetentionDays: workspace.messageRetentionDays }, data: { retentionRunAt: now } });
    emitLive({ k: "data.changed", w: workspace.id });
  }
  return { deleted: counts.messages, done };
}

// Once a UTC day for each workspace whose notice has passed (FR-71).
export const retentionSweep: EnterpriseSweepStep = async (now, deadline) => {
  const due = await prisma.workspace.findMany({
    where: {
      messageRetentionDays: { not: null },
      AND: [
        { OR: [{ retentionStartsAt: null }, { retentionStartsAt: { lte: now } }] },
        { OR: [{ retentionRunAt: null }, { retentionRunAt: { lt: startOfUtcDay(now) } }] },
      ],
    },
    select: { id: true, name: true, messageRetentionDays: true },
    orderBy: [{ retentionRunAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
  });
  let count = 0;
  let done = true;
  for (const workspace of due) {
    if (Date.now() >= deadline) return { count, done: false };
    try {
      const result = await runWorkspace({ ...workspace, messageRetentionDays: workspace.messageRetentionDays! }, now, deadline);
      count += result.deleted;
      done &&= result.done;
    } catch (error) {
      // One workspace's failure never stops the others; it is tried again.
      captureError(error, { area: "retention", workspaceId: workspace.id });
      done = false;
    }
  }
  return { count, done };
};
