import { prisma } from "../../db/prisma";
import { captureError } from "../../observability/sentry";
import { CYCLE_TX, CYCLE_WORKSPACE_SELECT, lockCycles, runWorkspaceCycles } from "../cycle-runner";
import type { WorkSweepStep } from "./types";

// Cycles run themselves (work FRD, FR-39, FR-41, FR-42): for each workspace
// with cycles on, under its advisory lock, complete cycles whose end has
// passed (frozen report, roll-over, CYCLE_COMPLETED, CYCLE_ENDED work event),
// start the next, keep two upcoming, and take the day's snapshot. Each
// workspace is its own transaction, so one failing workspace never holds
// back the others; state is re-read under the lock, so a second sweep
// running at the same time changes nothing (NFR-11).
export const runCycles: WorkSweepStep = async (now, deadline) => {
  const workspaces = await prisma.workspace.findMany({ where: { cyclesEnabled: true }, orderBy: { id: "asc" }, select: { id: true } });
  let count = 0;
  let failed = false;
  for (const { id } of workspaces) {
    if (Date.now() >= deadline) return { done: false, count };
    try {
      count += await prisma.$transaction(async (tx) => {
        await lockCycles(tx, id);
        const workspace = await tx.workspace.findUnique({ where: { id }, select: CYCLE_WORKSPACE_SELECT });
        return workspace?.cyclesEnabled ? runWorkspaceCycles(tx, workspace, now) : 0;
      }, CYCLE_TX);
    } catch (error) {
      failed = true;
      captureError(error, { area: "work-sweep", step: "runCycles", workspaceId: id });
    }
  }
  return { done: !failed, count };
};
