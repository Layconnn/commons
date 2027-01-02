import { DOMAIN_CHECK_INTERVAL_MS } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { checkPending } from "./domains";

// Domain checks (H7 TDD, Single sign-on; FRD FR-6, FR-56): every pending
// domain about every 10 minutes until its checkUntil, oldest check first.
const BATCH = 50;
const AT_ONCE = 5;
// The sweep's own start time moves a little between runs.
const SLACK_MS = 60_000;

export const domainSweep: EnterpriseSweepStep = async (now, deadline) => {
  const due = await prisma.workspaceDomain.findMany({
    where: { verifiedAt: null, checkUntil: { gt: now }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(now.getTime() - DOMAIN_CHECK_INTERVAL_MS + SLACK_MS) } }] },
    orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    take: BATCH,
  });
  let verified = 0;
  for (let index = 0; index < due.length; index += AT_ONCE) {
    if (Date.now() >= deadline) return { count: verified, done: false };
    const results = await Promise.all(due.slice(index, index + AT_ONCE).map((row) => checkPending(row, now)));
    verified += results.filter(Boolean).length;
  }
  return { count: verified, done: due.length < BATCH };
};
