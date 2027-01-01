import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Domain checks: pending domains every 10 minutes until checkUntil (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 9 replaces this body. Until then there is nothing to do.
export const domainSweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
