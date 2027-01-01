import type { EnterpriseSweepStep } from "../enterprise/sweep-types";

// Guest expiry: GUEST_EXPIRING 3 days ahead (once), removal at the date (via SYSTEM) (H7 TDD; FRD FR-6). Registered in server/enterprise/sweep.ts by row 1;
// row 4 replaces this body. Until then there is nothing to do.
export const guestExpirySweep: EnterpriseSweepStep = async () => ({ count: 0, done: true });
