import { IMPORT_RESUME_HOURS } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { captureError } from "../observability/sentry";
import { stopImport } from "./import.service";

const SWEEP_BATCH = 50;

// Import clean-up (H7 TDD; FRD FR-6, FR-53): stops imports still running
// after 24 hours and keeps what they made; their importer can undo it. The
// sweep's own pruning drops ImportItem rows 8 days after an import ends.
export const importSweep: EnterpriseSweepStep = async (now, deadline) => {
  const due = await prisma.importJob.findMany({
    where: { status: "RUNNING", createdAt: { lte: new Date(now.getTime() - IMPORT_RESUME_HOURS * 60 * 60 * 1000) } },
    orderBy: { createdAt: "asc" },
    take: SWEEP_BATCH,
    select: { id: true },
  });
  let count = 0;
  let failed = false;
  for (const job of due) {
    if (Date.now() >= deadline) return { count, done: false };
    try {
      if (await stopImport(job.id, null)) count += 1;
    } catch (error) {
      captureError(error, { area: "imports", jobId: job.id });
      failed = true;
    }
  }
  return { count, done: !failed && due.length < SWEEP_BATCH };
};
