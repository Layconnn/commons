import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Import clean-up: cancels RUNNING jobs older than 24 hours (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 8 replaces this body. Until then there is nothing to do.
export const importSweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
