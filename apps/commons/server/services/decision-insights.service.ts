import type { DecisionHealthFilter } from "@repo/validators/decision";
import type { DecisionHealthInput, DecisionTimelineInput } from "@repo/validators/decision-insights";
import type { OutcomeResult, RevisitChoice } from "@repo/validators/follow-through";
import type { Prisma } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { actorLabel } from "./decision-record";
import { decisionFilterWhere } from "./decision.service";
import { fullMemberWhere, hasFullMember } from "../enterprise/membership";

// Read models for the timeline and decision health (signature depth TDD,
// "Read models"; FRD FR-33 to FR-36). Indexed reads only: no cache, the
// client refetches on live notices (lib/live/rules.ts).

// ---------------------------------------------------------------------------
// Health (FR-35, FR-36)
// ---------------------------------------------------------------------------

// The counts, in the order the health board shows them. Each decision
// count is a filter of the shared codec, so a count opens its own list.
export const HEALTH_KEYS = ["overdueRevisits", "waitingReviews", "failedAssumptions", "openQuestions", "outcomeReviewsDue", "noOwner", "decidedNoPlan"] as const;
export type HealthKey = (typeof HEALTH_KEYS)[number];
export type HealthCounts = Record<HealthKey, number>;

// Decision counts and the health filter each one is (decision.service's
// decisionFilterWhere excludes superseded decisions where FR-35 says so).
const DECISION_HEALTH: ReadonlyArray<readonly [Exclude<HealthKey, "openQuestions">, DecisionHealthFilter]> = [
  ["overdueRevisits", "overdue-revisit"],
  ["waitingReviews", "waiting-review"],
  ["failedAssumptions", "failed-assumption"],
  ["outcomeReviewsDue", "outcome-due"],
  ["noOwner", "no-owner"],
  // Work (H5 FR-24): decided over a week ago, not a Policy, and no task serves it.
  ["decidedNoPlan", "decided-no-plan"],
];

export function healthTotal(counts: HealthCounts) {
  return HEALTH_KEYS.reduce((sum, key) => sum + counts[key], 0);
}

function emptyCounts(): HealthCounts {
  return { overdueRevisits: 0, waitingReviews: 0, failedAssumptions: 0, openQuestions: 0, outcomeReviewsDue: 0, noOwner: 0, decidedNoPlan: 0 };
}

// Open questions: unanswered, in this workspace. A deleted comment or
// discussion takes its question with it (cascade), so it is never counted (FR-8).
const openQuestionWhere = (workspaceIds: string[]): Prisma.CommentQuestionWhereInput => ({
  workspaceId: workspaceIds.length === 1 ? workspaceIds[0] : { in: workspaceIds },
  answeredAt: null,
});

const liveDecisions = (workspaceIds: string[], health: DecisionHealthFilter, now: Date): Prisma.DecisionWhereInput => ({
  workspaceId: workspaceIds.length === 1 ? workspaceIds[0] : { in: workspaceIds },
  deletedAt: null,
  AND: decisionFilterWhere({ health }, now),
});

// ---------------------------------------------------------------------------
// Timeline (FR-33, FR-34)
// ---------------------------------------------------------------------------

export type TimelineEventKind = "PROPOSED" | "FINALIZED" | "SUPERSEDED" | "REVISITED" | "OUTCOME_REVIEWED";
export type TimelineEvent = {
  kind: TimelineEventKind;
  at: Date;
  // REVISITED: the choice made; OUTCOME_REVIEWED: the result.
  detail: RevisitChoice | OutcomeResult | null;
};

// A decision sits in the month of its decided date, or its created date while
// it is a proposal. Months are UTC, like every stored date in the record.
export function timelineAt(decision: { decidedAt: Date | null; createdAt: Date }) {
  return decision.decidedAt ?? decision.createdAt;
}

export function monthKey(date: Date) {
  return date.toISOString().slice(0, 7);
}

// The cursor is the last item's place in the order: "<ISO time>_<id>".
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_(c[a-z0-9]{20,32})$/;

export function encodeCursor(item: { at: Date; id: string }) {
  return `${item.at.toISOString()}_${item.id}`;
}

export function decodeCursor(cursor: string | undefined) {
  if (cursor === undefined) return null;
  const match = CURSOR.exec(cursor);
  const at = match ? new Date(match[1]) : null;
  if (!match || !at || Number.isNaN(at.getTime())) throw new AppError("BAD_REQUEST", "That page of the timeline is no longer valid. Reload to start again.");
  return { at, id: match[2] };
}

type Placed = { id: string; at: Date };

// Newest first; the id breaks ties the same way the database does.
export function compareTimeline(a: Placed, b: Placed) {
  const byTime = b.at.getTime() - a.at.getTime();
  if (byTime) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

// Events of one decision that happened in the month it is shown under.
export function eventsInMonth(
  decision: { createdAt: Date; decidedAt: Date | null; supersededAt: Date | null; revisits: Array<{ createdAt: Date; choice: string }>; outcomes: Array<{ createdAt: Date; result: OutcomeResult }> },
  month: string,
): TimelineEvent[] {
  const events: TimelineEvent[] = [
    { kind: "PROPOSED", at: decision.createdAt, detail: null },
    ...(decision.decidedAt ? [{ kind: "FINALIZED" as const, at: decision.decidedAt, detail: null }] : []),
    ...(decision.supersededAt ? [{ kind: "SUPERSEDED" as const, at: decision.supersededAt, detail: null }] : []),
    ...decision.revisits.map((revisit) => ({ kind: "REVISITED" as const, at: revisit.createdAt, detail: revisit.choice as RevisitChoice })),
    ...decision.outcomes.map((outcome) => ({ kind: "OUTCOME_REVIEWED" as const, at: outcome.createdAt, detail: outcome.result })),
  ];
  return events.filter((event) => monthKey(event.at) === month).sort((a, b) => a.at.getTime() - b.at.getTime());
}

async function requireMember(workspaceId: string, userId: string) {
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Workspace not found.");
}

const timelineSelect = {
  id: true,
  question: true,
  type: true,
  status: true,
  confidence: true,
  reversibility: true,
  createdAt: true,
  decidedAt: true,
  supersededAt: true,
  revisitAt: true,
  owner: { select: { id: true, name: true, username: true } },
  revisits: { select: { createdAt: true, choice: true }, orderBy: { createdAt: "desc" }, take: 24 },
  outcomes: { select: { createdAt: true, result: true }, orderBy: { createdAt: "desc" }, take: 24 },
} as const;

export const decisionInsightsService = {
  // Decisions newest first by decided (or, for proposals, created) date, a
  // page at a time (FR-33). Ordering by "decided or created" is two indexed
  // streams merged: decided decisions by decidedAt, proposals by createdAt.
  async timeline(userId: string, input: DecisionTimelineInput) {
    await requireMember(input.workspaceId, userId);
    const cursor = decodeCursor(input.cursor);
    const where: Prisma.DecisionWhereInput = {
      workspaceId: input.workspaceId,
      deletedAt: null,
      workspace: { members: hasFullMember(userId) },
      // Type, owner, status, confidence (and health) filters, as on the list (FR-34).
      AND: decisionFilterWhere(input),
    };
    const after = (field: "decidedAt" | "createdAt"): Prisma.DecisionWhereInput => {
      if (!cursor) return {};
      return field === "decidedAt"
        ? { OR: [{ decidedAt: { lt: cursor.at } }, { decidedAt: cursor.at, id: { lt: cursor.id } }] }
        : { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] };
    };
    const placed = { id: true, decidedAt: true, createdAt: true } as const;
    const [decided, proposals] = await Promise.all([
      prisma.decision.findMany({
        where: { ...where, decidedAt: { not: null }, ...after("decidedAt") },
        select: placed,
        orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
        take: input.take + 1,
      }),
      prisma.decision.findMany({
        where: { ...where, decidedAt: null, ...after("createdAt") },
        select: placed,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.take + 1,
      }),
    ]);
    const merged = [...decided, ...proposals].map((row) => ({ id: row.id, at: timelineAt(row) })).sort(compareTimeline);
    const page = merged.slice(0, input.take);
    const rows = page.length ? await prisma.decision.findMany({ where: { id: { in: page.map((row) => row.id) }, workspaceId: input.workspaceId }, select: timelineSelect }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const items = page.flatMap(({ id, at }) => {
      const row = byId.get(id);
      if (!row) return [];
      const month = monthKey(at);
      const { owner, revisits, outcomes, ...decision } = row;
      return [{
        ...decision,
        at,
        month,
        owner: owner ? { id: owner.id, label: actorLabel(owner) } : null,
        events: eventsInMonth({ ...decision, revisits, outcomes }, month),
      }];
    });
    const last = page.at(-1);
    return { items, nextCursor: merged.length > input.take && last ? encodeCursor(last) : null };
  },

  // The six counts for one workspace (FR-35), in one transaction so they are
  // read at the same moment.
  async health(userId: string, input: DecisionHealthInput) {
    await requireMember(input.workspaceId, userId);
    const now = new Date();
    const ids = [input.workspaceId];
    const results = await prisma.$transaction([
      ...DECISION_HEALTH.map(([, health]) => prisma.decision.count({ where: liveDecisions(ids, health, now) })),
      prisma.commentQuestion.count({ where: openQuestionWhere(ids) }),
    ]);
    const counts = emptyCounts();
    DECISION_HEALTH.forEach(([key], index) => { counts[key] = results[index] ?? 0; });
    counts.openQuestions = results[DECISION_HEALTH.length] ?? 0;
    return { counts, total: healthTotal(counts), checkedAt: now };
  },

  // Home's health cards (FR-36): every workspace of the member with a
  // non-zero count, the most in need first. One grouped count per measure.
  async healthForHome(userId: string) {
    const memberships = await prisma.workspaceMember.findMany({
      where: fullMemberWhere(undefined, userId),
      select: { workspace: { select: { id: true, name: true } } },
    });
    if (!memberships.length) return { workspaces: [] };
    const ids = memberships.map((membership) => membership.workspace.id);
    const now = new Date();
    const [decisionGroups, questionGroups] = await Promise.all([
      Promise.all(DECISION_HEALTH.map(([, health]) => prisma.decision.groupBy({
        by: ["workspaceId"], where: liveDecisions(ids, health, now), _count: { _all: true },
      }))),
      prisma.commentQuestion.groupBy({ by: ["workspaceId"], where: openQuestionWhere(ids), _count: { _all: true } }),
    ]);
    const byWorkspace = new Map(ids.map((id) => [id, emptyCounts()]));
    DECISION_HEALTH.forEach(([key], index) => {
      for (const group of decisionGroups[index] ?? []) {
        const counts = byWorkspace.get(group.workspaceId);
        if (counts) counts[key] = group._count._all;
      }
    });
    for (const group of questionGroups) {
      const counts = byWorkspace.get(group.workspaceId);
      if (counts) counts.openQuestions = group._count._all;
    }
    const workspaces = memberships
      .map(({ workspace }) => {
        const counts = byWorkspace.get(workspace.id) ?? emptyCounts();
        return { id: workspace.id, name: workspace.name, counts, total: healthTotal(counts) };
      })
      .filter((workspace) => workspace.total > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    return { workspaces };
  },
};
