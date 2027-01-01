import { auditFiltersSchema, AUDIT_EXPORT_FORMATS, type DataControlsView, type ExportView } from "@repo/validators/enterprise";
import { z } from "zod";

import type { Prisma, WorkspaceExport } from "../../app/generated/prisma/client";
import { AUDIT_FILE_TYPES, auditFileName } from "../../lib/enterprise/audit-csv";
import { EXPORT_ATTEMPTS, EXPORT_LEASE_MS, EXPORT_LIFETIME_DAYS, EXPORT_LINK_SECONDS, EXPORT_MIN_BUILD_MS, EXPORTS_PER_DAY } from "../../lib/enterprise/limits";
import { auditFile } from "../audit/audit.service";
import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { effectiveCapabilities, holdsCapability } from "../enterprise/capabilities";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { activityActorLabel } from "../services/activity.service";
import { configuredStorage, type FileStorage } from "../services/files/storage";
import { notificationService } from "../services/notification.service";
import { requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { contentDisposition } from "../work/download";
import { workspaceExportFiles } from "./export-files";
import { zipEntries } from "./export-zip";

// Exports (H7 TDD, Data retention and workspace export; FRD FR-29, FR-74,
// FR-75): "Start export" queues a job, the sweep builds it into private file
// storage (the workspace as a zip, a large audit log as CSV or JSON Lines)
// and its requester is notified; the file is deleted after 7 days. Who may
// download is checked again each time, as the permission stands then.

type Context = { requestId: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPORTS_SHOWN = 20;
const EXPIRE_BATCH = 50;
const NO_STORAGE = "Workspace export needs file storage, which isn't set up on this server.";
const NOT_FOUND = "Export not found.";
const TOO_LARGE = { WORKSPACE: "This workspace is too large to export in one go.", AUDIT: "This export is too large to prepare in one go. Narrow the filters and try again." } as const;
const COULD_NOT_BUILD = "The export could not be prepared. Start it again.";

const keyOf = (job: Pick<WorkspaceExport, "id" | "workspaceId">, extension: string) => `exports/${job.workspaceId}/${job.id}.${extension}`;

function toView(row: WorkspaceExport): ExportView {
  const ready = row.status === "READY";
  return {
    id: row.id, kind: row.kind, status: row.status, requestedBy: { id: row.requestedById, label: row.requestedByLabel },
    sizeBytes: row.sizeBytes, error: row.status === "FAILED" ? row.error : null, createdAt: row.createdAt, completedAt: row.completedAt,
    // While a job is being built this column holds its lease.
    expiresAt: ready || row.status === "EXPIRED" ? row.expiresAt : null,
  };
}

const exportsOf = async (workspaceId: string) => (await prisma.workspaceExport.findMany({
  where: { workspaceId, kind: "WORKSPACE" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: EXPORTS_SHOWN,
})).map(toView);

export const workspaceExportService = {
  // The Data page and its banner: managers read the periods, people who may
  // export also see the exports.
  async get(userId: string, input: { workspaceId: string }): Promise<DataControlsView> {
    const effective = await effectiveCapabilities(input.workspaceId, userId);
    if (!effective) throw new AppError("NOT_FOUND", "Workspace not found.");
    const canExport = holdsCapability(effective, "EXPORT_WORKSPACE");
    if (effective.role === "MEMBER" && !canExport) throw new AppError("FORBIDDEN", "You don't have access to this page.");
    const [workspace, exports] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { messageRetentionDays: true, retentionStartsAt: true, retentionRunAt: true, auditRetentionDays: true } }),
      canExport ? exportsOf(input.workspaceId) : [],
    ]);
    return { workspaceId: input.workspaceId, ...workspace, storageConfigured: Boolean(configuredStorage()), canManage: effective.role === "OWNER", canExport, exports };
  },

  async list(userId: string, input: { workspaceId: string }, context: Context): Promise<ExportView[]> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.EXPORT_WORKSPACE, context.requestId);
    return exportsOf(input.workspaceId);
  },

  // FR-74: one at a time, 3 a day; one that failed does not count.
  async start(userId: string, input: { workspaceId: string }, context: Context, now = new Date()): Promise<ExportView> {
    const { workspaceId } = input;
    await requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.EXPORT_WORKSPACE, context.requestId);
    if (!configuredStorage()) throw new AppError("BAD_REQUEST", NO_STORAGE);
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
      if (await tx.workspaceExport.count({ where: { workspaceId, kind: "WORKSPACE", status: { in: ["QUEUED", "BUILDING"] } } })) {
        throw new AppError("CONFLICT", "An export is already being prepared.");
      }
      const today = await tx.workspaceExport.count({ where: { workspaceId, kind: "WORKSPACE", status: { not: "FAILED" }, createdAt: { gt: new Date(now.getTime() - DAY_MS) } } });
      if (today >= EXPORTS_PER_DAY) throw new AppError("CONFLICT", `A workspace can be exported ${EXPORTS_PER_DAY} times a day. Try again tomorrow.`);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      return tx.workspaceExport.create({ data: { workspaceId, kind: "WORKSPACE", requestedById: userId, requestedByLabel: activityActorLabel(user) } });
    });
    emitLive({ k: "data.changed", w: workspaceId, by: userId });
    return toView(row);
  },

  // A download link for 15 minutes. Who started it does not matter: the
  // permission for what it holds does, as it is now.
  async downloadUrl(userId: string, exportId: string, now = new Date()): Promise<string> {
    const row = await prisma.workspaceExport.findUnique({ where: { id: exportId }, include: { workspace: { select: { slug: true } } } });
    const effective = row && await effectiveCapabilities(row.workspaceId, userId);
    if (!row || !effective || !holdsCapability(effective, row.kind === "AUDIT" ? "VIEW_AUDIT_LOG" : "EXPORT_WORKSPACE")) throw new AppError("NOT_FOUND", NOT_FOUND);
    if (row.status === "EXPIRED" || (row.status === "READY" && row.expiresAt && row.expiresAt <= now)) throw new AppError("NOT_FOUND", "This export has expired. Start a new one.");
    if (row.status !== "READY" || !row.storageKey) throw new AppError("NOT_FOUND", "This export isn't ready.");
    const storage = configuredStorage();
    if (!storage) throw new AppError("BAD_REQUEST", NO_STORAGE);
    const { contentType, fileName } = fileOf(row, row.workspace.slug);
    return storage.signDownload(row.storageKey, { contentType, contentDisposition: contentDisposition(fileName) }, EXPORT_LINK_SECONDS);
  },
};

// ---------------------------------------------------------------------------
// The sweep's step (FR-6)
// ---------------------------------------------------------------------------

// What the job's filters column holds: what audit.service stored for an audit
// export, and how often the sweep has tried to build it.
const storedSchema = z.object({ filters: auditFiltersSchema, format: z.enum(AUDIT_EXPORT_FORMATS).default("csv"), until: z.coerce.date().optional(), attempts: z.number().int().default(0) });
const storedOf = (row: Pick<WorkspaceExport, "filters">) => storedSchema.parse(row.filters ?? {});

function fileOf(row: Pick<WorkspaceExport, "kind" | "filters" | "createdAt">, slug: string) {
  if (row.kind === "WORKSPACE") return { extension: "zip", contentType: "application/zip", fileName: `${slug}-export-${row.createdAt.toISOString().slice(0, 10)}.zip` };
  const { format } = storedOf(row);
  return { extension: format, contentType: AUDIT_FILE_TYPES[format], fileName: auditFileName(slug, format, row.createdAt) };
}

async function* encoded(chunks: AsyncIterable<string>): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  for await (const chunk of chunks) yield encoder.encode(chunk);
}

class OutOfTime extends Error {}

async function* until(deadline: number, chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  for await (const chunk of chunks) {
    if (Date.now() >= deadline) throw new OutOfTime();
    yield chunk;
  }
}

// The oldest waiting job, or one whose builder was cut off. Two sweeps never
// take the same one.
async function claimNext(): Promise<WorkspaceExport | null> {
  const clock = new Date();
  const [claimed] = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "WorkspaceExport" SET "status" = 'BUILDING', "expiresAt" = ${new Date(clock.getTime() + EXPORT_LEASE_MS)}
    WHERE "id" = (
      SELECT "id" FROM "WorkspaceExport"
      WHERE "status" = 'QUEUED' OR ("status" = 'BUILDING' AND "expiresAt" < ${clock})
      ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return claimed ? prisma.workspaceExport.findUnique({ where: { id: claimed.id } }) : null;
}

async function build(row: WorkspaceExport, storage: FileStorage, now: Date, deadline: number): Promise<"ready" | "again" | "failed"> {
  const { workspaceId } = row;
  const stored = storedOf(row);
  const attempts = stored.attempts + 1;
  const extension = row.kind === "WORKSPACE" ? "zip" : stored.format;
  const storageKey = keyOf(row, extension);
  const mine = { id: row.id, status: "BUILDING" as const };
  // The key and the attempt are written first, so a build cut off anywhere is counted and its file can be found.
  await prisma.workspaceExport.updateMany({ where: mine, data: { storageKey, filters: { ...(row.filters as Prisma.JsonObject | null), attempts } } });
  emitLive({ k: "data.changed", w: workspaceId });
  try {
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, slug: true } });
    const chunks = row.kind === "WORKSPACE"
      ? zipEntries(workspaceExportFiles(workspaceId, { now, origin: process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ?? "" }))
      : encoded(auditFile(workspaceId, { filters: stored.filters, format: stored.format, until: stored.until ?? row.createdAt }));
    const sizeBytes = await storage.putStream(storageKey, until(deadline, chunks), fileOf(row, workspace.slug).contentType);
    const saved = await prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceExport.updateMany({ where: mine, data: { status: "READY", sizeBytes, error: null, completedAt: now, expiresAt: new Date(now.getTime() + EXPORT_LIFETIME_DAYS * DAY_MS) } });
      if (count && row.kind === "WORKSPACE") await recordAudit(tx, {
        workspaceId,
        actor: row.requestedById ? { type: "USER", userId: row.requestedById, label: row.requestedByLabel } : "system",
        action: "WORKSPACE_EXPORTED",
        target: { type: "EXPORT", id: row.id, label: workspace.name },
        details: { sizeBytes },
      });
      return count > 0;
    });
    // The workspace was deleted meanwhile: so is the file.
    if (!saved) { await storage.delete(storageKey); return "failed"; }
  } catch (error) {
    const slow = error instanceof OutOfTime;
    if (!slow) captureError(error, { area: "exports", exportId: row.id });
    await storage.delete(storageKey).catch(() => undefined);
    const last = attempts >= EXPORT_ATTEMPTS;
    await prisma.workspaceExport.updateMany({
      where: mine,
      data: last ? { status: "FAILED", storageKey: null, error: slow ? TOO_LARGE[row.kind] : COULD_NOT_BUILD, completedAt: now, expiresAt: null } : { status: "QUEUED", storageKey: null, expiresAt: null },
    });
    emitLive({ k: "data.changed", w: workspaceId });
    return last ? "failed" : "again";
  }
  emitLive({ k: "data.changed", w: workspaceId });
  if (row.requestedById) {
    try {
      await notificationService.enqueueEnterpriseNotice({
        actorUserId: null, workspaceId, type: "EXPORT_READY", recipientUserIds: [row.requestedById],
        message: row.kind === "AUDIT" ? "Your audit log export is ready to download." : "Your workspace export is ready to download.",
        dedupeKey: row.id, metadata: { exportId: row.id, exportKind: row.kind },
      });
    } catch (error) {
      // The export is saved and on its page; a lost notification is reported, not thrown.
      captureError(error, { area: "exports", exportId: row.id });
    }
  }
  return "ready";
}

// Files past their 7 days go, and their exports read as expired.
async function expireOld(storage: FileStorage, now: Date, deadline: number): Promise<{ count: number; done: boolean }> {
  const due = await prisma.workspaceExport.findMany({ where: { status: "READY", expiresAt: { lte: now } }, orderBy: { expiresAt: "asc" }, take: EXPIRE_BATCH, select: { id: true, workspaceId: true, storageKey: true } });
  let count = 0;
  let failed = false;
  for (const row of due) {
    if (Date.now() >= deadline) return { count, done: false };
    try {
      if (row.storageKey) await storage.delete(row.storageKey);
      await prisma.workspaceExport.updateMany({ where: { id: row.id, status: "READY" }, data: { status: "EXPIRED", storageKey: null } });
      emitLive({ k: "data.changed", w: row.workspaceId });
      count += 1;
    } catch (error) {
      // Left as it is (downloads already refuse it); the next run tries again.
      captureError(error, { area: "exports", exportId: row.id });
      failed = true;
    }
  }
  return { count, done: !failed && due.length < EXPIRE_BATCH };
}

export const exportSweep: EnterpriseSweepStep = async (now, deadline) => {
  const storage = configuredStorage();
  if (!storage) {
    // Storage was taken away after the job was queued (FR-75).
    const waiting = await prisma.workspaceExport.findMany({ where: { status: { in: ["QUEUED", "BUILDING"] } }, select: { workspaceId: true } });
    if (waiting.length) await prisma.workspaceExport.updateMany({ where: { status: { in: ["QUEUED", "BUILDING"] } }, data: { status: "FAILED", error: NO_STORAGE, completedAt: now, expiresAt: null } });
    for (const workspaceId of new Set(waiting.map((row) => row.workspaceId))) emitLive({ k: "data.changed", w: workspaceId });
    return { count: waiting.length, done: true };
  }
  const expired = await expireOld(storage, now, deadline);
  let count = expired.count;
  const done = expired.done;
  for (;;) {
    if (deadline - Date.now() < EXPORT_MIN_BUILD_MS) {
      const waiting = await prisma.workspaceExport.count({ where: { status: "QUEUED" } });
      return { count, done: done && !waiting };
    }
    const row = await claimNext();
    if (!row) return { count, done };
    const result = await build(row, storage, now, deadline);
    if (result === "ready") count += 1;
    // Tried again on the next call, with a full budget.
    if (result === "again") return { count, done: false };
  }
};
