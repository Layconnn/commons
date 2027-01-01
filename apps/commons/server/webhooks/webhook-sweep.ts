import { WEBHOOK_SWEEP_BUDGET_MS, WEBHOOK_SWEEP_PARALLEL } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { captureError } from "../observability/sentry";
import { attemptDelivery } from "./deliver";

// Webhook retries (H7 TDD; FRD FR-6, FR-45): due deliveries in
// nextAttemptAt order, 20 at a time. Each is tried at most once per run, and
// the step keeps to its own share of the run, so slow receivers cannot use up
// the time of the steps after it; done: false asks the workflow to call again.
export const webhookSweep: EnterpriseSweepStep = async (now, deadline) => {
  const until = Math.min(deadline, Date.now() + WEBHOOK_SWEEP_BUDGET_MS);
  const tried: string[] = [];
  let count = 0;
  for (;;) {
    const due = await prisma.webhookDelivery.findMany({
      where: { status: "PENDING", nextAttemptAt: { lte: now }, ...(tried.length ? { id: { notIn: tried } } : {}) },
      orderBy: { nextAttemptAt: "asc" },
      take: WEBHOOK_SWEEP_PARALLEL,
      select: { id: true },
    });
    if (!due.length) return { count, done: true };
    if (Date.now() >= until) return { count, done: false };
    tried.push(...due.map((delivery) => delivery.id));
    const outcomes = await Promise.all(due.map((delivery) => attemptDelivery(delivery.id, { now }).catch((error) => {
      captureError(error, { area: "webhooks", deliveryId: delivery.id });
      return "skipped" as const;
    })));
    count += outcomes.filter((outcome) => outcome !== "skipped").length;
  }
};
