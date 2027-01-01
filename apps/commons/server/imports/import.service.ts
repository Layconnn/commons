import type { ImportBatchResult, ImportItemInput, ImportJobView, ImportKind, ImportSource, addImportBatchInputSchema, finishImportInputSchema, importSourceInputSchema, startImportInputSchema } from "@repo/validators/enterprise";
import type { z } from "zod";

import type { Prisma } from "../../app/generated/prisma/client";
import { IMPORT_BATCH_MAX_BYTES, IMPORT_MAX_PAGES, IMPORT_MAX_ROWS, IMPORT_RESUME_HOURS, IMPORT_UNDO_DAYS } from "../../lib/enterprise/limits";
import { countsText, IMPORT_SOURCE, totalOf } from "../../lib/imports/labels";
import { plural } from "../../lib/imports/paths";
import type { ImportCounts } from "../../lib/imports/types";
import { prisma, prismaTx } from "../db/prisma";
import { runWithVia } from "../enterprise/actor-context";
import { recordAudit, type RecordAuditInput } from "../enterprise/audit";
import { requireCapability } from "../enterprise/capabilities";
import { fullMemberRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive, type LiveNoticeInput } from "../live/publish";
import { captureError } from "../observability/sentry";
import { canReadPage, requirePage } from "../pages/page.access";
import { memberLabel, recordActivity } from "../services/activity.service";
import { notificationService } from "../services/notification.service";
import { isManagerRole } from "../../lib/pages/permissions";
import { requireTask } from "../work/work.access";
import { assertRoom, convertItems, linkImportedPages, lockTree, writePages, writeRows, type ImportTarget, type Written } from "./import-pages";
import { writeTasks, type Unmatched } from "./import-tasks";
import { undoItems } from "./import-undo";

// Imports (H7 TDD, Imports; FRD FR-49 to FR-55). The browser reads the files
// and sends batches; here each one is checked again and written in one
// transaction with its ImportItem rows, so a batch sent twice changes
// nothing and an interrupted import goes on from its last batch. Everything
// takes IMPORT_DATA. An import into someone's private page is theirs alone:
// nobody else sees it listed, in the feed or in live notices.

type Tx = Prisma.TransactionClient;
type StartInput = z.infer<typeof startImportInputSchema>;
type BatchInput = z.infer<typeof addImportBatchInputSchema>;
type FinishInput = z.infer<typeof finishImportInputSchema>;
type SourceInput = z.infer<typeof importSourceInputSchema>;

export type ImportContext = { requestId: string; client?: RecordAuditInput["client"] };

const HOUR_MS = 60 * 60 * 1000;
const LIST_SIZE = 100;
const WARNINGS_MAX = 200;
const WARNING_LENGTH = 300;
// 50 pages and their to-dos, or an undo of a whole import.
const TX_OPTIONS = { timeout: 45_000, maxWait: 10_000 } as const;
const NOT_FOUND = "Import not found.";
const ENDED = "This import has already ended.";

export const JOB = {
  id: true, workspaceId: true, kind: true, name: true, status: true, parentPageId: true, expected: true, created: true, warnings: true, lastBatch: true,
  createdById: true, createdByLabel: true, createdAt: true, completedAt: true, undoneAt: true,
} satisfies Prisma.ImportJobSelect;
export type JobRow = Prisma.ImportJobGetPayload<{ select: typeof JOB }>;

export function countsOf(value: Prisma.JsonValue): ImportCounts {
  const record = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const read = (key: string) => (typeof record[key] === "number" ? record[key] : 0);
  return { pages: read("pages"), databases: read("databases"), rows: read("rows"), tasks: read("tasks") };
}
const warningsOf = (value: Prisma.JsonValue): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

const endedAt = (job: Pick<JobRow, "completedAt" | "createdAt">) => job.completedAt ?? job.createdAt;
const undoOpen = (job: JobRow, now = new Date()) => (job.status === "COMPLETED" || job.status === "CANCELLED")
  && totalOf(countsOf(job.created)) > 0 && now.getTime() - endedAt(job).getTime() < IMPORT_UNDO_DAYS * 24 * HOUR_MS;

function view(job: JobRow): ImportJobView {
  return {
    id: job.id, workspaceId: job.workspaceId, kind: job.kind, name: job.name, status: job.status, parentPageId: job.parentPageId,
    expected: countsOf(job.expected), created: countsOf(job.created), warnings: warningsOf(job.warnings), lastBatch: job.lastBatch,
    createdBy: { id: job.createdById, label: job.createdByLabel }, createdAt: job.createdAt, completedAt: job.completedAt, undoneAt: job.undoneAt,
    canUndo: undoOpen(job),
  };
}

// An import somewhere the viewer can't read (a private page, or one deleted
// for good) is the importer's alone.
async function visible(userId: string, job: Pick<JobRow, "parentPageId" | "createdById">): Promise<boolean> {
  return job.parentPageId === null || job.createdById === userId || canReadPage(prismaTx, userId, job.parentPageId);
}

async function requireJob(userId: string, jobId: string, requestId: string): Promise<JobRow> {
  const job = await prisma.importJob.findUnique({ where: { id: jobId }, select: JOB });
  if (!job || !(await fullMemberRole(prismaTx, job.workspaceId, userId)) || !(await visible(userId, job))) throw new AppError("NOT_FOUND", NOT_FOUND);
  await requireCapability(job.workspaceId, userId, "IMPORT_DATA", requestId);
  return job;
}

// Only the importer goes on with an import.
async function requireOwnJob(userId: string, jobId: string, requestId: string): Promise<JobRow> {
  const job = await requireJob(userId, jobId, requestId);
  if (job.createdById !== userId) throw new AppError("FORBIDDEN", "Only the person who started this import can go on with it.");
  return job;
}

async function lockJob(tx: Tx, jobId: string): Promise<JobRow> {
  await tx.$queryRaw`SELECT "id" FROM "ImportJob" WHERE "id" = ${jobId} FOR UPDATE`;
  const job = await tx.importJob.findUnique({ where: { id: jobId }, select: JOB });
  if (!job) throw new AppError("NOT_FOUND", NOT_FOUND);
  return job;
}

// An import into a private page never reaches the workspace (NFR-2 of H4).
async function isPrivate(db: Tx, job: Pick<JobRow, "parentPageId">): Promise<boolean> {
  if (!job.parentPageId) return false;
  const parent = await db.page.findUnique({ where: { id: job.parentPageId }, select: { access: true } });
  // A destination that is gone: no telling, so nobody is told.
  return !parent || parent.access === "PRIVATE";
}

const notice = (job: Pick<JobRow, "id" | "workspaceId" | "createdById">, hidden: boolean, by: string | null): LiveNoticeInput => ({
  k: "import.changed", w: job.workspaceId, x: job.id, ...(by ? { by } : {}), ...(hidden && job.createdById ? { u: job.createdById, s: "p" as const } : {}),
});

// The page tree, tasks and the import itself, for whoever may see them.
export function emitImport(job: Pick<JobRow, "id" | "workspaceId" | "createdById">, hidden: boolean, by: string | null, tasks: boolean) {
  // Hidden with nobody left to tell.
  if (hidden && !job.createdById) return;
  const base = notice(job, hidden, by);
  emitLive(base);
  const { x: _job, ...rest } = base;
  void _job;
  emitLive({ ...rest, k: "page.changed" });
  if (tasks) emitLive({ k: "task.changed", w: job.workspaceId, ...(by ? { by } : {}) });
}

const viaImport = <T>(job: Pick<JobRow, "id" | "kind">, work: () => Promise<T>) => runWithVia({ via: "IMPORT", viaRef: job.id, viaLabel: `${IMPORT_SOURCE[job.kind]} import` }, work);
const isTasks = (kind: ImportKind) => kind === "CSV_TASKS";
const ALLOWED: Record<ImportKind, ImportItemInput["type"][]> = { MARKDOWN: ["page"], CSV_DATABASE: ["database", "row"], CSV_TASKS: ["task"], NOTION: ["page", "database", "row"] };

const summaryOf = (job: Pick<JobRow, "name" | "kind">, counts: ImportCounts) => ({ name: job.name, kind: job.kind, ...counts });

// What an import may hold (FR-49), named in the refusal.
function assertWithinLimits(counts: ImportCounts) {
  if (counts.pages > IMPORT_MAX_PAGES) throw new AppError("BAD_REQUEST", `An import takes up to ${plural(IMPORT_MAX_PAGES, "page")}.`);
  if (counts.rows > IMPORT_MAX_ROWS) throw new AppError("BAD_REQUEST", `An import takes up to ${plural(IMPORT_MAX_ROWS, "database row")}.`);
  if (counts.tasks > IMPORT_MAX_ROWS) throw new AppError("BAD_REQUEST", `An import takes up to ${plural(IMPORT_MAX_ROWS, "task")}.`);
}

async function requireDestination(db: Tx, userId: string, workspaceId: string, pageId: string) {
  const page = await requirePage(db, userId, pageId, "edit", { workspaceId });
  if (page.isTemplate || page.kind === "DATABASE" || page.databaseId) throw new AppError("BAD_REQUEST", "Choose a page. Databases, their rows and templates can’t hold an import.");
  return page;
}

const expired = (job: Pick<JobRow, "createdAt">, now = new Date()) => now.getTime() - job.createdAt.getTime() >= IMPORT_RESUME_HOURS * HOUR_MS;

// Stops a running import and keeps what it made (FR-53). By the person, or
// by the sweep after 24 hours (by: null).
export async function stopImport(jobId: string, by: string | null): Promise<JobRow | null> {
  const stopped = await prisma.$transaction(async (tx) => {
    const job = await lockJob(tx, jobId);
    if (job.status !== "RUNNING") return null;
    const updated = await tx.importJob.update({ where: { id: jobId }, data: { status: "CANCELLED", completedAt: new Date() }, select: JOB });
    return { job: updated, hidden: await isPrivate(tx, job) };
  });
  if (!stopped) return null;
  await linkImportedPages(jobId).catch((error) => captureError(error, { area: "imports", jobId }));
  emitImport(stopped.job, stopped.hidden, by, isTasks(stopped.job.kind));
  return stopped.job;
}

const UNMATCHED: [keyof Unmatched, string, string][] = [["assignee", "assignee", "a member here"], ["team", "team", "a team here"], ["decision", "decision", "a decision here"]];

// Adds to the import's warnings; names that matched nothing stay one line per
// field however many batches they came in.
function withWarnings(current: string[], added: string[], unmatched?: Unmatched): string[] {
  const next = [...current];
  for (const [field, one, where] of UNMATCHED) {
    const count = unmatched?.[field] ?? 0;
    if (!count) continue;
    const pattern = new RegExp(`^([\\d,]+) ${one}s? didn’t match`);
    const index = next.findIndex((warning) => pattern.test(warning));
    const total = count + (index >= 0 ? Number(pattern.exec(next[index]!)![1]!.replace(/,/g, "")) : 0);
    const text = `${plural(total, one)} didn’t match ${where} and ${total === 1 ? "was" : "were"} left empty.`;
    if (index >= 0) next[index] = text;
    else next.push(text);
  }
  for (const warning of added) if (!next.includes(warning)) next.push(warning.slice(0, WARNING_LENGTH).toWellFormed());
  return next.slice(0, WARNINGS_MAX);
}

export const importService = {
  async list(userId: string, workspaceId: string, requestId: string): Promise<ImportJobView[]> {
    await requireCapability(workspaceId, userId, "IMPORT_DATA", requestId);
    const jobs = await prisma.importJob.findMany({ where: { workspaceId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: LIST_SIZE, select: JOB });
    // One check per destination, not per import.
    const readable = new Map<string, boolean>();
    for (const job of jobs) if (job.parentPageId && job.createdById !== userId && !readable.has(job.parentPageId)) readable.set(job.parentPageId, await canReadPage(prismaTx, userId, job.parentPageId));
    return jobs.filter((job) => !job.parentPageId || job.createdById === userId || readable.get(job.parentPageId)).map(view);
  },

  async get(userId: string, jobId: string, requestId: string): Promise<ImportJobView> {
    return view(await requireJob(userId, jobId, requestId));
  },

  // FR-49, FR-53: the counts are checked before anything is written.
  async start(userId: string, input: StartInput, context: ImportContext): Promise<ImportJobView> {
    await requireCapability(input.workspaceId, userId, "IMPORT_DATA", context.requestId);
    const tasks = isTasks(input.kind);
    // Importing pages is creating pages (FR-17).
    if (!tasks) await requireCapability(input.workspaceId, userId, "CREATE_PAGE", context.requestId);
    assertWithinLimits(input.expected);
    if (!totalOf(input.expected)) throw new AppError("BAD_REQUEST", "There is nothing to import in this file.");

    // One of theirs that ran out of time no longer stands in the way.
    const running = await prisma.importJob.findMany({ where: { workspaceId: input.workspaceId, createdById: userId, status: "RUNNING" }, select: { id: true, createdAt: true } });
    for (const job of running) if (expired(job)) await stopImport(job.id, null);

    const { job, hidden } = await prisma.$transaction(async (tx) => {
      // One running import per person and workspace, however many tabs ask.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`import:${input.workspaceId}:${userId}`}))`;
      if (await tx.importJob.count({ where: { workspaceId: input.workspaceId, createdById: userId, status: "RUNNING" } })) {
        throw new AppError("CONFLICT", "You already have an import in progress. Resume or cancel it first.");
      }
      const parent = !tasks && input.parentPageId ? await requireDestination(tx, userId, input.workspaceId, input.parentPageId) : null;
      const pages = input.expected.pages + input.expected.databases + input.expected.rows;
      await assertRoom(tx, input.workspaceId, pages, `This import has ${plural(pages, "page")} and rows, more than this workspace has room for. A workspace holds up to 5,000.`);
      const secret = parent?.access === "PRIVATE";
      const created = await tx.importJob.create({
        data: { workspaceId: input.workspaceId, kind: input.kind, name: input.name.toWellFormed(), parentPageId: parent?.id ?? null, expected: input.expected, created: countsOf(null), createdById: userId, createdByLabel: await memberLabel(tx, userId) },
        select: JOB,
      });
      await recordAudit(tx, {
        workspaceId: input.workspaceId, actor: { type: "USER", userId }, action: "IMPORT_STARTED",
        target: { type: "IMPORT", id: created.id, label: secret ? "into a private page" : created.name },
        details: { source: IMPORT_SOURCE[input.kind], ...(secret ? {} : input.expected) }, client: context.client,
      });
      return { job: created, hidden: secret };
    });
    emitLive(notice(job, hidden, userId));
    return view(job);
  },

  // FR-53: one batch. Items already made are answered again, not made again.
  async addBatch(userId: string, input: BatchInput, context: ImportContext): Promise<ImportBatchResult> {
    const before = await requireOwnJob(userId, input.jobId, context.requestId);
    if (!isTasks(before.kind)) await requireCapability(before.workspaceId, userId, "CREATE_PAGE", context.requestId);
    if (before.status !== "RUNNING") throw new AppError("CONFLICT", ENDED);
    if (expired(before)) {
      await stopImport(before.id, null);
      throw new AppError("CONFLICT", `An import can be resumed for ${IMPORT_RESUME_HOURS} hours. This one has been stopped; what it made is kept.`);
    }
    if (Buffer.byteLength(JSON.stringify(input.items)) > IMPORT_BATCH_MAX_BYTES) throw new AppError("BAD_REQUEST", "This batch is over 900 KB.");
    if (input.items.some((item) => !ALLOWED[before.kind].includes(item.type))) throw new AppError("BAD_REQUEST", "This import doesn’t take items of that type.");
    const keys = input.items.map((item) => item.sourceKey);
    if (new Set(keys).size !== keys.length || keys.some((key) => Buffer.byteLength(key) > 1000 || key.includes("\u0000"))) throw new AppError("BAD_REQUEST", "Each item in a batch needs its own short key.");

    const contents = convertItems(before.id, input.items);
    return viaImport(before, async () => {
      const result = await prisma.$transaction(async (tx) => {
        const job = await lockJob(tx, input.jobId);
        if (job.status !== "RUNNING") throw new AppError("CONFLICT", ENDED);
        if (input.batch > job.lastBatch + 1) throw new AppError("CONFLICT", "An earlier part of this import is missing. Resume it to go on.");
        const existing = await tx.importItem.findMany({ where: { jobId: job.id, sourceKey: { in: keys } }, select: { sourceKey: true, kind: true, refId: true } });
        const made = new Set(existing.map((item) => item.sourceKey));
        const fresh = input.items.filter((item) => !made.has(item.sourceKey));
        const counts = countsOf(job.created);
        for (const item of fresh) counts[item.type === "page" ? "pages" : item.type === "database" ? "databases" : item.type === "row" ? "rows" : "tasks"] += 1;
        assertWithinLimits(counts);

        const written: Written[] = [];
        let warnings = warningsOf(job.warnings);
        let databaseIds: string[] = [];
        let hidden = false;
        if (fresh.length) {
          const parent = job.parentPageId ? await requireDestination(tx, userId, job.workspaceId, job.parentPageId) : null;
          hidden = parent?.access === "PRIVATE";
          const target: ImportTarget = { jobId: job.id, workspaceId: job.workspaceId, userId, label: await memberLabel(tx, userId), parentId: parent?.id ?? null, access: parent?.access ?? "WORKSPACE", contents };
          if (!isTasks(job.kind)) await lockTree(tx, job.workspaceId);
          const pages = await writePages(tx, target, fresh.filter((item) => item.type === "page" || item.type === "database"));
          const rows = await writeRows(tx, target, fresh.filter((item) => item.type === "row"));
          const tasks = await writeTasks(tx, target, fresh.filter((item) => item.type === "task"));
          written.push(...pages.written, ...rows.written, ...tasks.written);
          databaseIds = rows.databaseIds;
          warnings = withWarnings(warnings, [...pages.warnings, ...rows.warnings], tasks.unmatched);
          await tx.importItem.createMany({ data: written.map((item) => ({ jobId: job.id, sourceKey: item.sourceKey, kind: item.kind, refId: item.refId })) });
        } else {
          hidden = await isPrivate(tx, job);
        }
        await tx.importJob.update({ where: { id: job.id }, data: { created: counts, warnings, lastBatch: Math.max(job.lastBatch, input.batch) } });
        return { created: [...existing.map((item) => ({ ...item, kind: item.kind as Written["kind"] })), ...written], hidden, databaseIds };
      }, TX_OPTIONS);
      const live = notice(before, result.hidden, userId);
      emitLive(live);
      // A database someone is already looking at fills as rows arrive.
      for (const databaseId of result.databaseIds) emitLive({ k: "database.changed", w: before.workspaceId, g: databaseId, by: userId, ...(result.hidden ? { u: userId, s: "p" as const } : {}) });
      return { batch: input.batch, created: result.created };
    });
  },

  // FR-54: one event for the whole import, and word to the importer.
  async finish(userId: string, input: FinishInput, context: ImportContext): Promise<ImportJobView> {
    const before = await requireOwnJob(userId, input.jobId, context.requestId);
    if (before.status === "COMPLETED") return view(before);
    if (before.status !== "RUNNING") throw new AppError("CONFLICT", ENDED);
    await linkImportedPages(before.id);
    return viaImport(before, async () => {
      const result = await prisma.$transaction(async (tx) => {
        const job = await lockJob(tx, input.jobId);
        if (job.status === "COMPLETED") return { job, hidden: false, again: true };
        if (job.status !== "RUNNING") throw new AppError("CONFLICT", ENDED);
        const created = countsOf(job.created);
        if (totalOf(created) < totalOf(countsOf(job.expected))) throw new AppError("CONFLICT", "Part of this import is still missing. Resume it to go on.");
        const hidden = await isPrivate(tx, job);
        const updated = await tx.importJob.update({ where: { id: job.id }, data: { status: "COMPLETED", completedAt: new Date(), warnings: withWarnings(input.warnings, warningsOf(job.warnings)) }, select: JOB });
        if (!hidden) await recordActivity(tx, { workspaceId: job.workspaceId, actorUserId: userId, kind: "IMPORT_COMPLETED", subjectType: "IMPORT", subjectId: job.id, summary: summaryOf(job, created) });
        return { job: updated, hidden, again: false };
      });
      if (!result.again) {
        emitImport(result.job, result.hidden, userId, isTasks(result.job.kind));
        await tell(result.job, userId, "done", `Imported ${countsText(countsOf(result.job.created))} from ${IMPORT_SOURCE[result.job.kind]}.`, context.requestId);
      }
      return view(result.job);
    });
  },

  // FR-53: stops it and keeps what was made; undo is there for the rest. Its
  // importer, or an owner or admin.
  async cancel(userId: string, jobId: string, context: ImportContext): Promise<ImportJobView> {
    const job = await requireJob(userId, jobId, context.requestId);
    if (job.createdById !== userId && !isManagerRole(await fullMemberRole(prismaTx, job.workspaceId, userId))) throw new AppError("FORBIDDEN", "Only the person who started this import, an owner or an admin can stop it.");
    const stopped = await stopImport(jobId, userId);
    if (!stopped && job.status === "RUNNING") return view(await requireJob(userId, jobId, context.requestId));
    if (!stopped && job.status !== "CANCELLED") throw new AppError("CONFLICT", ENDED);
    return view(stopped ?? job);
  },

  // FR-55: pages and databases to the trash, untouched tasks deleted.
  async undo(userId: string, jobId: string, context: ImportContext): Promise<ImportJobView> {
    const before = await requireJob(userId, jobId, context.requestId);
    if (before.status === "UNDONE") return view(before);
    return viaImport(before, async () => {
      const result = await prisma.$transaction(async (tx) => {
        const job = await lockJob(tx, jobId);
        if (job.status === "UNDONE") return { job, hidden: false, again: true };
        if (job.status === "RUNNING") throw new AppError("CONFLICT", "Cancel this import before undoing it.");
        if (!undoOpen(job)) throw new AppError("CONFLICT", `An import can be undone for ${IMPORT_UNDO_DAYS} days.`);
        const hidden = await isPrivate(tx, job);
        const role = await fullMemberRole(tx, job.workspaceId, userId);
        if (!role) throw new AppError("NOT_FOUND", NOT_FOUND);
        const undone = await undoItems(tx, job, { userId, role, label: await memberLabel(tx, userId) });
        const updated = await tx.importJob.update({ where: { id: jobId }, data: { status: "UNDONE", undoneAt: new Date(), warnings: withWarnings(undone.kept, warningsOf(job.warnings)) }, select: JOB });
        if (!hidden) await recordActivity(tx, { workspaceId: job.workspaceId, actorUserId: userId, kind: "IMPORT_UNDONE", subjectType: "IMPORT", subjectId: job.id, summary: summaryOf(job, countsOf(job.created)) });
        await recordAudit(tx, {
          workspaceId: job.workspaceId, actor: { type: "USER", userId, role }, action: "IMPORT_UNDONE", target: { type: "IMPORT", id: job.id, label: hidden ? "into a private page" : job.name },
          details: { trashed: undone.trashed, deletedTasks: undone.deletedTasks, keptTasks: undone.keptTasks, keptPages: undone.keptPages }, client: context.client,
        });
        return { job: updated, hidden, again: false };
      }, TX_OPTIONS);
      if (!result.again) {
        emitImport(result.job, result.hidden, userId, isTasks(result.job.kind));
        await tell(result.job, userId, "undone", result.hidden ? "An import into your private page was undone." : `The import “${result.job.name}” was undone.`, context.requestId);
      }
      return view(result.job);
    });
  },

  // "Imported from Notion by Ada on 3 Jan" (FR-54): for anyone who can read
  // the page or task, whether or not they can import.
  async source(userId: string, input: SourceInput): Promise<ImportSource | null> {
    let jobId: string | null;
    if ("pageId" in input) {
      const page = await requirePage(prismaTx, userId, input.pageId, "read", { workspaceId: input.workspaceId });
      jobId = (await prisma.page.findUnique({ where: { id: page.id }, select: { importJobId: true } }))?.importJobId ?? null;
    } else {
      const { task } = await requireTask(prismaTx, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
      jobId = (await prisma.task.findUnique({ where: { id: task.id }, select: { importJobId: true } }))?.importJobId ?? null;
    }
    const job = jobId ? await prisma.importJob.findFirst({ where: { id: jobId, workspaceId: input.workspaceId }, select: { kind: true, createdByLabel: true, createdAt: true } }) : null;
    return job ? { kind: job.kind, by: job.createdByLabel, at: job.createdAt } : null;
  },
};

// The importer hears when it is done or undone (FR-55, FR-77).
async function tell(job: JobRow, actorUserId: string, what: "done" | "undone", message: string, requestId: string) {
  if (!job.createdById) return;
  try {
    await notificationService.enqueueEnterpriseNotice({
      requestId, actorUserId, workspaceId: job.workspaceId, type: "IMPORT_FINISHED", recipientUserIds: [job.createdById], message, dedupeKey: `${job.id}:${what}`, metadata: { importId: job.id },
    });
  } catch (error) {
    // The import is saved; a lost notification is reported, not thrown.
    captureError(error, { area: "imports", jobId: job.id });
  }
}
