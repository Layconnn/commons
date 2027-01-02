import type { TwoStepRuleView } from "@repo/validators/enterprise";

import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { fullMemberRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import type { Client } from "../services/session.service";
import { getMembershipRole, requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { lockRule, lockTwoStep } from "./locks";

// The rule itself (H7 TDD, Required two-step; FRD FR-81, FR-87). What it does
// to the people it covers is in requirement.ts.

type Context = { requestId: string; client?: (Pick<Client, "device"> & { ip: string | null }) | null };

const requireOwner = (userId: string, workspaceId: string, context: Context) => requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);

async function peopleWithout(workspaceId: string): Promise<string[]> {
  // membership: guest-aware (the rule covers guests)
  const rows = await prisma.workspaceMember.findMany({ where: { workspaceId, user: { totpEnabledAt: null, closedAt: null } }, select: { userId: true } });
  return rows.map((row) => row.userId);
}

async function view(userId: string, workspaceId: string): Promise<TwoStepRuleView> {
  const [workspace, owner, people, without] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { twoStepRequired: true, ssoEnabled: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } }),
    // membership: guest-aware (the rule covers guests)
    prisma.workspaceMember.count({ where: { workspaceId, user: { closedAt: null } } }),
    peopleWithout(workspaceId),
  ]);
  return { workspaceId, required: workspace.twoStepRequired, ownTwoStep: Boolean(owner.totpEnabledAt), people, without: without.length, ssoEnabled: workspace.ssoEnabled };
}

export const twoStepRuleService = {
  async get(userId: string, workspaceId: string, context: Context): Promise<TwoStepRuleView> {
    await requireOwner(userId, workspaceId, context);
    return view(userId, workspaceId);
  },

  // Signs nobody out: from the commit on, requests of people without two-step
  // are answered as from outside this workspace.
  async set(userId: string, input: { workspaceId: string; required: boolean }, context: Context): Promise<TwoStepRuleView> {
    const { workspaceId, required } = input;
    await requireOwner(userId, workspaceId, context);
    const changed = await prisma.$transaction(async (tx) => {
      const current = await lockRule(tx, workspaceId);
      // Ownership may have moved since the first check.
      if ((await fullMemberRole(tx, workspaceId, userId)) !== "OWNER") throw new AppError("FORBIDDEN", "Only the workspace owner can change this.");
      if (current === required) return false;
      if (required && !(await lockTwoStep(tx, userId))) throw new AppError("BAD_REQUEST", "Turn on two-step sign-in for your own account first.");
      await tx.workspace.update({ where: { id: workspaceId }, data: { twoStepRequired: required } });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: "USER", userId, role: "OWNER" },
        action: required ? "TWO_STEP_REQUIRED" : "TWO_STEP_NOT_REQUIRED",
        target: { type: "WORKSPACE", id: workspaceId, label: "Two-step sign-in" },
        client: context.client,
      });
      return true;
    });
    if (changed) {
      emitLive({ k: "twostep.changed", w: workspaceId, by: userId });
      // Each person it concerns: their connection ends and comes back with
      // the channels they may hear now (server/live/publish.ts).
      for (const person of await peopleWithout(workspaceId)) emitLive({ k: "twostep.changed", u: person });
    }
    return view(userId, workspaceId);
  },

  // FR-87: who still lacks two-step, for the Owner and Admins, and only while
  // the rule is on. Ids of people they already see in the members list.
  async people(userId: string, workspaceId: string): Promise<{ required: boolean; without: string[] }> {
    const role = await getMembershipRole(workspaceId, userId);
    if (role !== "OWNER" && role !== "ADMIN") throw new AppError("FORBIDDEN", "Only the owner and admins can see this.");
    const { twoStepRequired } = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { twoStepRequired: true } });
    return { required: twoStepRequired, without: twoStepRequired ? await peopleWithout(workspaceId) : [] };
  },
};
