import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Exports: builds QUEUED workspace and audit exports into storage, expires old files (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 11 replaces this body. Until then there is nothing to do.
export const exportSweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
