import { GRAPH_NODE_LIMIT, type DecisionGraphInput } from "@repo/validators/decision-insights";
import type { DecisionLinkType } from "@repo/validators/decision-link";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { decisionFilterWhere } from "./decision.service";
import { fullMemberWhere } from "../enterprise/membership";

// The decision graph's data (signature depth FRD, F10, FR-31; TDD,
// Performance): the most recently updated decisions as nodes, with ids and
// labels only (no bodies), and every link and supersession between them as an
// edge. The browser lays it out (lib/decision-graph/layout.ts). Served by
// decisionInsights.graph; the other insights reads live in
// decision-insights.service.ts.

// "Show all" still stops somewhere: a picture past this many nodes is not
// readable, and the List tab carries the same links.
export const GRAPH_SHOW_ALL_LIMIT = 2_000;

export type GraphEdgeType = DecisionLinkType | "REPLACES";

export type GraphNode = {
  id: string;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  type: string;
};

// An edge reads from `from` to `to`: "from depends on to", "from replaces to".
export type GraphEdge = { id: string; from: string; to: string; type: GraphEdgeType };

export const decisionGraphService = {
  async graph(userId: string, input: DecisionGraphInput) {
    const member = await prisma.workspaceMember.findFirst({
      where: fullMemberWhere(input.workspaceId, userId),
      select: { id: true },
    });
    if (!member) throw new AppError("NOT_FOUND", "Workspace not found.");
    const limit = input.all ? GRAPH_SHOW_ALL_LIMIT : GRAPH_NODE_LIMIT;
    const where = { workspaceId: input.workspaceId, deletedAt: null, AND: decisionFilterWhere({ type: input.type, status: input.status }) };
    const [rows, total] = await prisma.$transaction([
      prisma.decision.findMany({
        where,
        select: { id: true, question: true, status: true, type: true },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: limit,
      }),
      prisma.decision.count({ where }),
    ]);
    const ids = rows.map((row) => row.id);
    const [links, supersessions] = ids.length ? await prisma.$transaction([
      prisma.decisionLink.findMany({
        where: { workspaceId: input.workspaceId, fromId: { in: ids }, toId: { in: ids } },
        select: { id: true, fromId: true, toId: true, type: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.decisionSupersession.findMany({
        where: { workspaceId: input.workspaceId, previousDecisionId: { in: ids }, replacementDecisionId: { in: ids } },
        select: { id: true, previousDecisionId: true, replacementDecisionId: true },
      }),
    ]) : [[], []];
    const edges: GraphEdge[] = [
      ...links.map((link) => ({ id: link.id, from: link.fromId, to: link.toId, type: link.type })),
      ...supersessions.map((link) => ({ id: link.id, from: link.replacementDecisionId, to: link.previousDecisionId, type: "REPLACES" as const })),
    ];
    const nodes: GraphNode[] = rows;
    return { nodes, edges, total, truncated: total > rows.length, limit };
  },
};
