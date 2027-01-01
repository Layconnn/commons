import {
  DECISION_LINK_LABELS,
  type AddDecisionLinkInput,
  type DecisionLinkCandidatesInput,
  type DecisionLinkType,
  type ListDecisionLinksInput,
  type RemoveDecisionLinkInput,
} from "@repo/validators/decision-link";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { recordActivity } from "./activity.service";
import { actorLabel, lockDecision, requireMutationMember, type Tx } from "./decision-record";
import { canSteward } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";

// Links between decisions (signature depth FRD, F10, FR-29, FR-30; TDD,
// Security). A link reads from its first decision: "A depends on B" is stored
// as from A to B and shows on B as "Needed by A". Replaces and replaced by
// come from supersession and show beside links, but are never stored here.
// Stewards of either decision add and remove links; each change is one
// activity event in the same transaction (FR-39, NFR-2), and its live notice
// refreshes both ends.

const linkedSelect = { id: true, question: true, status: true, type: true, createdById: true, ownerId: true, deletedAt: true } as const;

// Links that read the same both ways: a reverse copy is a duplicate.
const SYMMETRIC: ReadonlySet<DecisionLinkType> = new Set(["CONFLICTS_WITH", "RELATES_TO"]);

export type LinkKind = DecisionLinkType | "REPLACES" | "REPLACED_BY";

async function requireMember(workspaceId: string, userId: string) {
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Decision not found.");
  return member.role;
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// Whether `toId` already depends on `fromId`, directly or through others, so
// that "from depends on to" would close a loop. Follows DEPENDS_ON from the
// target; UNION stops at decisions already seen.
async function dependsOn(tx: Tx, workspaceId: string, startId: string, targetId: string) {
  const rows = await tx.$queryRaw<Array<{ found: boolean }>>`
    WITH RECURSIVE reach("id") AS (
      SELECT ${startId}::text
      UNION
      SELECT l."toId" FROM "DecisionLink" l
      JOIN reach r ON l."fromId" = r."id"
      WHERE l."workspaceId" = ${workspaceId} AND l."type" = 'DEPENDS_ON'
    )
    SELECT EXISTS (SELECT 1 FROM reach WHERE "id" = ${targetId}) AS "found"
  `;
  return Boolean(rows[0]?.found);
}

// Locks two decisions in a fixed order, so two links between the same pair
// queue instead of deadlocking.
async function lockPair(tx: Tx, workspaceId: string, a: string, b: string) {
  for (const id of [a, b].sort()) await lockDecision(tx, workspaceId, id);
}

// One link inside the caller's transaction (FR-29): the checks, the row and
// its activity event. decisionLinkService.add wraps it; a check dialog's
// "Link as conflicts with" uses it from decisionService.create and finalize
// (H6 FR-39) so the proposal and its link commit together.
export async function linkDecisionsTx(tx: Tx, input: {
  workspaceId: string;
  fromId: string;
  toId: string;
  type: DecisionLinkType;
  userId: string;
  role: WorkspaceRole;
  label: string;
}) {
  if (input.fromId === input.toId) throw new AppError("BAD_REQUEST", "A decision can't link to itself.");
  // Loops can close through decisions other than these two, so adding
  // a dependency waits for any other in the workspace (NFR-2).
  if (input.type === "DEPENDS_ON") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`decision-links:${input.workspaceId}`}, 0))`;
  }
  await lockPair(tx, input.workspaceId, input.fromId, input.toId);
  const pair = await tx.decision.findMany({
    where: { id: { in: [input.fromId, input.toId] }, workspaceId: input.workspaceId, deletedAt: null },
    select: linkedSelect,
  });
  const from = pair.find((item) => item.id === input.fromId);
  const to = pair.find((item) => item.id === input.toId);
  // A decision in another workspace is not found here, which refuses it.
  if (!from || !to) throw new AppError("NOT_FOUND", "Decision not found.");
  if (!canSteward(input.role, from, input.userId) && !canSteward(input.role, to, input.userId)) {
    throw new AppError("FORBIDDEN", "Only a steward of one of these decisions can link them.");
  }
  const existing = await tx.decisionLink.findFirst({
    where: {
      workspaceId: input.workspaceId, type: input.type,
      OR: [
        { fromId: from.id, toId: to.id },
        ...(SYMMETRIC.has(input.type) ? [{ fromId: to.id, toId: from.id }] : []),
      ],
    },
    select: { id: true },
  });
  if (existing) throw new AppError("CONFLICT", "These decisions are already linked that way.");
  if (input.type === "DEPENDS_ON" && await dependsOn(tx, input.workspaceId, to.id, from.id)) {
    throw new AppError("CONFLICT", `That would make a loop: “${to.question}” already depends on this decision.`);
  }
  const link = await tx.decisionLink.create({
    data: { workspaceId: input.workspaceId, fromId: from.id, toId: to.id, type: input.type, createdById: input.userId, createdByLabel: input.label },
    select: { id: true, fromId: true, toId: true, type: true, createdAt: true },
  });
  await recordActivity(tx, {
    workspaceId: input.workspaceId,
    actorUserId: input.userId,
    actorLabel: input.label,
    kind: "DECISION_LINKED",
    subjectType: "DECISION",
    subjectId: from.id,
    summary: { question: from.question, linkId: link.id, type: link.type, toId: to.id, toQuestion: to.question },
  });
  return link;
}

export const decisionLinkService = {
  // Both directions of every link on a decision, worded for this side, then
  // its supersession. Links to deleted decisions are hidden.
  async list(userId: string, input: ListDecisionLinksInput) {
    const role = await requireMember(input.workspaceId, userId);
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
      select: {
        ...linkedSelect,
        linksFrom: { orderBy: { createdAt: "asc" }, select: { id: true, type: true, createdByLabel: true, createdAt: true, to: { select: linkedSelect } } },
        linksTo: { orderBy: { createdAt: "asc" }, select: { id: true, type: true, createdByLabel: true, createdAt: true, from: { select: linkedSelect } } },
        predecessorLink: { select: { createdAt: true, authorizedByLabel: true, previousDecision: { select: linkedSelect } } },
        replacementLink: { select: { createdAt: true, authorizedByLabel: true, replacementDecision: { select: linkedSelect } } },
      },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    const stewardHere = canSteward(role, decision, userId);
    const other = (record: { id: string; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED"; type: string }) => ({
      id: record.id, question: record.question, status: record.status, type: record.type,
    });

    type Item = {
      id: string;
      kind: LinkKind;
      label: string;
      decision: ReturnType<typeof other>;
      createdByLabel: string;
      createdAt: Date;
      // Only stored links can be removed; supersession stays (FR-30).
      linkId: string | null;
      canRemove: boolean;
    };
    const items: Item[] = [];
    for (const link of decision.linksFrom) {
      if (link.to.deletedAt) continue;
      items.push({
        id: link.id, kind: link.type, label: DECISION_LINK_LABELS[link.type].from, decision: other(link.to),
        createdByLabel: link.createdByLabel, createdAt: link.createdAt, linkId: link.id,
        canRemove: stewardHere || canSteward(role, link.to, userId),
      });
    }
    for (const link of decision.linksTo) {
      if (link.from.deletedAt) continue;
      items.push({
        id: link.id, kind: link.type, label: DECISION_LINK_LABELS[link.type].to, decision: other(link.from),
        createdByLabel: link.createdByLabel, createdAt: link.createdAt, linkId: link.id,
        canRemove: stewardHere || canSteward(role, link.from, userId),
      });
    }
    const previous = decision.predecessorLink;
    if (previous && !previous.previousDecision.deletedAt) {
      items.push({
        id: `replaces:${previous.previousDecision.id}`, kind: "REPLACES", label: "Replaces", decision: other(previous.previousDecision),
        createdByLabel: previous.authorizedByLabel, createdAt: previous.createdAt, linkId: null, canRemove: false,
      });
    }
    const replacement = decision.replacementLink;
    if (replacement && !replacement.replacementDecision.deletedAt) {
      items.push({
        id: `replaced-by:${replacement.replacementDecision.id}`, kind: "REPLACED_BY", label: "Replaced by", decision: other(replacement.replacementDecision),
        createdByLabel: replacement.authorizedByLabel, createdAt: replacement.createdAt, linkId: null, canRemove: false,
      });
    }
    return { items, viewer: { canLink: stewardHere } };
  },

  // FR-29: same workspace, not itself, no duplicate, no DEPENDS_ON loop.
  async add(userId: string, input: AddDecisionLinkInput) {
    if (input.fromId === input.toId) throw new AppError("BAD_REQUEST", "A decision can't link to itself.");
    try {
      return await prisma.$transaction(async (tx) => {
        const role = await requireMutationMember(tx, input.workspaceId, userId);
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
        return linkDecisionsTx(tx, { ...input, userId, role, label: actorLabel(user) });
      });
    } catch (error) {
      // Two identical links raced past the check: the unique index decides.
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "These decisions are already linked that way.");
      throw error;
    }
  },

  // FR-30: a steward of either decision removes a link.
  async remove(userId: string, input: RemoveDecisionLinkInput) {
    return prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      const found = await tx.decisionLink.findFirst({
        where: { id: input.linkId, workspaceId: input.workspaceId },
        select: { fromId: true, toId: true },
      });
      if (!found) throw new AppError("NOT_FOUND", "That link was already removed.");
      await lockPair(tx, input.workspaceId, found.fromId, found.toId);
      const link = await tx.decisionLink.findFirst({
        where: { id: input.linkId, workspaceId: input.workspaceId },
        select: { id: true, type: true, from: { select: linkedSelect }, to: { select: linkedSelect } },
      });
      if (!link) throw new AppError("NOT_FOUND", "That link was already removed.");
      if (!canSteward(role, link.from, userId) && !canSteward(role, link.to, userId)) {
        throw new AppError("FORBIDDEN", "Only a steward of one of these decisions can remove this link.");
      }
      await tx.decisionLink.delete({ where: { id: link.id } });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        kind: "DECISION_UNLINKED",
        subjectType: "DECISION",
        subjectId: link.from.id,
        summary: { question: link.from.question, linkId: link.id, type: link.type, toId: link.to.id, toQuestion: link.to.question },
      });
      return { id: link.id, fromId: link.from.id, toId: link.to.id };
    });
  },

  // Decisions to link to, searched by question, most recently updated first.
  // Each carries the link types it already has with this decision, so the
  // picker can say so before the server refuses a duplicate.
  async candidates(userId: string, input: DecisionLinkCandidatesInput) {
    await requireMember(input.workspaceId, userId);
    const current = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
    const query = input.query?.trim();
    const rows = await prisma.decision.findMany({
      where: {
        workspaceId: input.workspaceId, deletedAt: null, id: { not: input.decisionId },
        ...(query ? { question: { contains: query, mode: "insensitive" as const } } : {}),
      },
      select: { id: true, question: true, status: true, type: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: input.take,
    });
    const ids = rows.map((row) => row.id);
    const links = ids.length ? await prisma.decisionLink.findMany({
      where: {
        workspaceId: input.workspaceId,
        OR: [{ fromId: input.decisionId, toId: { in: ids } }, { toId: input.decisionId, fromId: { in: ids } }],
      },
      select: { fromId: true, toId: true, type: true },
    }) : [];
    return {
      items: rows.map((row) => ({
        id: row.id, question: row.question, status: row.status, type: row.type,
        // "DEPENDS_ON" from here, "NEEDED_BY" when the other depends on this one.
        linked: links
          .filter((link) => link.fromId === row.id || link.toId === row.id)
          .map((link) => (link.type === "DEPENDS_ON" && link.fromId === row.id ? "NEEDED_BY" as const : link.type)),
      })),
    };
  },
};
