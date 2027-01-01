import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Message retention: once a UTC day per workspace past retentionStartsAt, in batches of 500 (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 11 replaces this body. Until then there is nothing to do.
export const retentionSweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
