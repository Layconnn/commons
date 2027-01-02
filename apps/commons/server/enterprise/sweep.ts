import { EXPORT_ROWS_KEEP_DAYS, IMPORT_ITEMS_KEEP_DAYS, WEBHOOK_PRUNE_DAYS } from "../../lib/enterprise/limits";
import { exportSweep } from "../data/workspace-export";
import { retentionSweep } from "../data/retention.service";
import { prisma } from "../db/prisma";
import { guestExpirySweep } from "../guests/guest-expiry";
import { importSweep } from "../imports/import-sweep";
import { captureError } from "../observability/sentry";
import { domainSweep } from "../sso/domain-sweep";
import { webhookSweep } from "../webhooks/webhook-sweep";
import { runWithVia } from "./actor-context";
import type { EnterpriseSweepStep } from "./sweep-types";

// The enterprise sweep (H7 TDD, Foundation; FRD FR-6), every 10 minutes from
// .github/workflows/enterprise-sweep.yml through /api/enterprise/sweep. Steps
// run in order with a shared time budget, then pruning. Everything runs
// "via SYSTEM" (FR-3). Every part is safe to repeat; work stops at the
// deadline and done: false asks the workflow to call again.

const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 1000;

// H7 slots (sweep steps): enterprise rows replace their own step's body in its file; the list is complete.
const STEPS: { name: string; run: EnterpriseSweepStep }[] = [
  { name: "webhooks", run: webhookSweep }, // H7 row 7
  { name: "domains", run: domainSweep }, // H7 row 9
  { name: "guestExpiry", run: guestExpirySweep }, // H7 row 4
  { name: "retention", run: retentionSweep }, // H7 row 11
  { name: "exports", run: exportSweep }, // H7 row 11
  { name: "imports", run: importSweep }, // H7 row 8
];
// /H7 slots

export type EnterpriseSweepReport = { done: boolean; pruned: number; steps: Record<string, number> };

// Admin events past each workspace's audit retention (FR-30, FR-73), webhook
// events and deliveries past 30 days, import items 8 days after their import
// finished, and the rows of exports that expired or failed 30 days ago.
// Bounded deletes so one run never holds a long lock.
export async function pruneEnterprise(now: Date): Promise<{ count: number; done: boolean }> {
  const day = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const [audit, deliveries, events, items, exports] = await Promise.all([
    prisma.$executeRaw`DELETE FROM "AuditEvent" WHERE "id" IN (
      SELECT a."id" FROM "AuditEvent" a JOIN "Workspace" w ON w."id" = a."workspaceId"
      WHERE a."createdAt" + make_interval(days => w."auditRetentionDays") < ${now} LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "WebhookDelivery" WHERE "id" IN (
      SELECT "id" FROM "WebhookDelivery" WHERE "createdAt" < ${day(WEBHOOK_PRUNE_DAYS)} LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "WebhookEvent" WHERE "id" IN (
      SELECT e."id" FROM "WebhookEvent" e WHERE e."createdAt" < ${day(WEBHOOK_PRUNE_DAYS)}
        AND NOT EXISTS (SELECT 1 FROM "WebhookDelivery" d WHERE d."eventId" = e."id") LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "ImportItem" WHERE ("jobId", "sourceKey") IN (
      SELECT i."jobId", i."sourceKey" FROM "ImportItem" i JOIN "ImportJob" j ON j."id" = i."jobId"
      WHERE j."status" <> 'RUNNING' AND COALESCE(j."undoneAt", j."completedAt", j."createdAt") < ${day(IMPORT_ITEMS_KEEP_DAYS)} LIMIT ${PRUNE_BATCH})`,
    prisma.$executeRaw`DELETE FROM "WorkspaceExport" WHERE "id" IN (
      SELECT "id" FROM "WorkspaceExport" WHERE "status" IN ('EXPIRED', 'FAILED') AND "createdAt" < ${day(EXPORT_ROWS_KEEP_DAYS)} LIMIT ${PRUNE_BATCH})`,
  ]);
  const counts = [audit, deliveries, events, items, exports];
  return { count: counts.reduce((sum, value) => sum + value, 0), done: counts.every((value) => value < PRUNE_BATCH) };
}

export async function runEnterpriseSweep(now: Date, deadline: number, steps: { name: string; run: EnterpriseSweepStep }[] = STEPS): Promise<EnterpriseSweepReport> {
  return runWithVia({ via: "SYSTEM" }, async () => {
    const report: EnterpriseSweepReport = { done: true, pruned: 0, steps: {} };
    const outOfTime = () => Date.now() >= deadline;

    for (const step of steps) {
      if (outOfTime()) return { ...report, done: false };
      try {
        const result = await step.run(now, deadline);
        report.steps[step.name] = result.count;
        if (!result.done) report.done = false;
      } catch (error) {
        captureError(error, { area: "enterprise-sweep", step: step.name });
        report.done = false;
      }
    }

    if (outOfTime()) return { ...report, done: false };
    try {
      const pruned = await pruneEnterprise(now);
      report.pruned = pruned.count;
      if (!pruned.done) report.done = false;
    } catch (error) {
      captureError(error, { area: "enterprise-sweep", step: "prune" });
      report.done = false;
    }
    return report;
  });
}
