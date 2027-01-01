import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Webhook retries: due PENDING deliveries in nextAttemptAt order, at most 20 in parallel, within the budget (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 7 replaces this body. Until then there is nothing to do.
export const webhookSweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
