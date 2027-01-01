import type {
  CapabilityExplain,
  CapabilityGrantView,
  GrantScope,
  PermissionsMatrix,
  addGrantInputSchema,
  setLowestRoleInputSchema,
} from "@repo/validators/enterprise";
import type { z } from "zod";

import { Prisma } from "../../app/generated/prisma/client";
import { CAPABILITIES, CAPABILITY_BY_KEY, LOWEST_LABELS, type CapabilityKey, type CapabilityLowest } from "../../lib/enterprise/capabilities";
import { GRANTS_PER_WORKSPACE } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { bumpCapabilityVersion } from "../enterprise/capabilities";
import { fullMemberRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel, memberLabel } from "../services/activity.service";
import type { Client } from "../services/session.service";
import { getMembershipRole, requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { capabilitySet } from "./capability-set";

// Roles and permissions (H7 TDD, Features; FRD FR-15, FR-16, FR-19). Every
// full member reads the policy; only the owner changes it (MANAGE_SECURITY).
// A change writes its admin event in the same transaction and, after commit,
// bumps the capability version, so the next request anywhere applies it
// (FR-17), and tells open tabs (permissions.changed).

type Tx = Prisma.TransactionClient;
type SetLowestRoleInput = z.output<typeof setLowestRoleInputSchema>;
type AddGrantInput = z.output<typeof addGrantInputSchema>;
export type PermissionsContext = { requestId: string; client?: (Pick<Client, "device"> & { ip: string | null }) | null };

const grantSelect = {
  id: true,
  capability: true,
  scope: true,
  userId: true,
  createdAt: true,
  team: { select: { id: true, handle: true, name: true, archivedAt: true } },
  membership: { select: { user: { select: { name: true, username: true } } } },
} satisfies Prisma.CapabilityGrantSelect;
type GrantRow = Prisma.CapabilityGrantGetPayload<{ select: typeof grantSelect }>;

function grantView(row: GrantRow): CapabilityGrantView {
  return {
    id: row.id,
    capability: row.capability,
    scope: row.scope,
    target: row.team
      ? { kind: "team", teamId: row.team.id, handle: row.team.handle, name: row.team.name, archived: row.team.archivedAt !== null }
      : { kind: "person", userId: row.userId ?? "", label: row.membership ? activityActorLabel(row.membership.user) : "Former member" },
    createdAt: row.createdAt,
  };
}

const targetLabel = (view: CapabilityGrantView) => (view.target.kind === "team" ? `@${view.target.handle}` : view.target.label);

// One policy change at a time per workspace, so the grant limit holds, and
// still by the owner: ownership may have moved since the first check.
async function lockForOwner(tx: Tx, workspaceId: string, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
  const role = await fullMemberRole(tx, workspaceId, userId);
  if (role !== "OWNER") throw new AppError("FORBIDDEN", "Only the workspace owner can change permissions.");
}

// After commit: the next check reads the new policy, and open tabs follow.
async function announce(workspaceId: string, userId: string) {
  await bumpCapabilityVersion(workspaceId);
  emitLive({ k: "permissions.changed", w: workspaceId, by: userId });
}

const currentLowest = async (tx: Tx, workspaceId: string, capability: CapabilityKey): Promise<CapabilityLowest> => {
  if (capability === "CREATE_CHANNEL") {
    const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { channelCreation: true } });
    return workspace.channelCreation === "MANAGERS" ? "ADMIN" : "MEMBER";
  }
  const row = await tx.capabilityPolicy.findUnique({ where: { workspaceId_capability: { workspaceId, capability } }, select: { lowestRole: true } });
  return row?.lowestRole ?? CAPABILITY_BY_KEY[capability].defaultLowest;
};

export const permissionsService = {
  // F3.1: every capability with its lowest role and grants, for any full member.
  async matrix(userId: string, input: { workspaceId: string }): Promise<PermissionsMatrix> {
    const role = await getMembershipRole(input.workspaceId, userId);
    if (!role) throw new AppError("NOT_FOUND", "Workspace not found.");
    const [workspace, policies, grants, teams] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { channelCreation: true } }),
      prisma.capabilityPolicy.findMany({ where: { workspaceId: input.workspaceId }, select: { capability: true, lowestRole: true } }),
      prisma.capabilityGrant.findMany({ where: { workspaceId: input.workspaceId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: grantSelect }),
      prisma.team.findMany({ where: { workspaceId: input.workspaceId, archivedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, handle: true, name: true } }),
    ]);
    const lowest = new Map<CapabilityKey, CapabilityLowest>(policies.map((row) => [row.capability, row.lowestRole]));
    lowest.set("CREATE_CHANNEL", workspace.channelCreation === "MANAGERS" ? "ADMIN" : "MEMBER");
    const views = grants.map(grantView);
    return {
      canEdit: role === "OWNER",
      rows: CAPABILITIES.map((capability) => ({
        capability: capability.key,
        label: capability.label,
        description: capability.description,
        lowestRole: lowest.get(capability.key) ?? capability.defaultLowest,
        defaultLowest: capability.defaultLowest,
        allowedLowest: [...capability.allowedLowest],
        grantable: capability.grants,
        grants: views.filter((grant) => grant.capability === capability.key),
      })),
      teams,
      grantCount: views.length,
      grantLimit: GRANTS_PER_WORKSPACE,
    };
  },

  // FR-15: an allowed lowest role only. A default leaves no row behind.
  async setLowestRole(userId: string, input: SetLowestRoleInput, context: PermissionsContext): Promise<{ success: true }> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    const { workspaceId, capability, lowestRole } = input;
    const definition = CAPABILITY_BY_KEY[capability];
    if (!definition.allowedLowest.includes(lowestRole)) {
      throw new AppError("BAD_REQUEST", `Choose ${definition.allowedLowest.map((value) => LOWEST_LABELS[value]).join(" or ")}.`);
    }
    const changed = await prisma.$transaction(async (tx) => {
      await lockForOwner(tx, workspaceId, userId);
      const from = await currentLowest(tx, workspaceId, capability);
      if (from === lowestRole) return false;
      if (capability === "CREATE_CHANNEL") {
        // The channel setting that predates H7 is this capability's policy.
        await tx.workspace.update({ where: { id: workspaceId }, data: { channelCreation: lowestRole === "ADMIN" ? "MANAGERS" : "MEMBERS" } });
      } else if (lowestRole === definition.defaultLowest) {
        await tx.capabilityPolicy.deleteMany({ where: { workspaceId, capability } });
      } else {
        await tx.capabilityPolicy.upsert({
          where: { workspaceId_capability: { workspaceId, capability } },
          create: { workspaceId, capability, lowestRole, updatedById: userId },
          update: { lowestRole, updatedById: userId },
        });
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: "USER", userId, role: "OWNER" },
        action: "POLICY_CHANGED",
        target: { type: "CAPABILITY", id: capability, label: definition.label },
        details: { capability, capabilityLabel: definition.label, from: LOWEST_LABELS[from], to: LOWEST_LABELS[lowestRole], fromRole: from, toRole: lowestRole },
        client: context.client,
      });
      return true;
    });
    if (changed) {
      await announce(workspaceId, userId);
      if (capability === "CREATE_CHANNEL") emitLive({ k: "workspace.updated", w: workspaceId, by: userId });
    }
    return { success: true };
  },

  // FR-16: a capability for an active team or a full member, beyond their role.
  async addGrant(userId: string, input: AddGrantInput, context: PermissionsContext): Promise<CapabilityGrantView> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    const { workspaceId, capability, scope } = input;
    const definition = CAPABILITY_BY_KEY[capability];
    const teamId = "teamId" in input.target ? input.target.teamId : null;
    const memberId = "userId" in input.target ? input.target.userId : null;
    if (definition.grants === "none") throw new AppError("BAD_REQUEST", "This permission can't be granted. Change its lowest role instead.");
    if (teamId && definition.grants === "people") throw new AppError("BAD_REQUEST", "This permission can only be granted to people.");
    if (scope === "TEAM_OWN" && !(teamId && definition.teamScope)) {
      throw new AppError("BAD_REQUEST", "Only a team's grant to finalize decisions can be limited to its own decisions.");
    }
    try {
      const view = await prisma.$transaction(async (tx) => {
        await lockForOwner(tx, workspaceId, userId);
        if (teamId) {
          const team = await tx.team.findFirst({ where: { id: teamId, workspaceId, archivedAt: null }, select: { id: true } });
          if (!team) throw new AppError("BAD_REQUEST", "Choose an active team of this workspace.");
        } else if (!memberId || !(await fullMemberRole(tx, workspaceId, memberId))) {
          throw new AppError("BAD_REQUEST", "Choose a member of this workspace. Guests can't be granted permissions.");
        }
        // The same grant, or one that already covers it.
        const covering: GrantScope[] = scope === "TEAM_OWN" ? ["ALL", "TEAM_OWN"] : ["ALL"];
        const existing = await tx.capabilityGrant.findFirst({ where: { workspaceId, capability, teamId, userId: memberId, scope: { in: covering } }, select: { id: true } });
        if (existing) throw new AppError("CONFLICT", teamId ? "This team already has this permission." : "This person already has this permission.");
        if ((await tx.capabilityGrant.count({ where: { workspaceId } })) >= GRANTS_PER_WORKSPACE) {
          throw new AppError("BAD_REQUEST", `A workspace can have up to ${GRANTS_PER_WORKSPACE} grants. Remove one first.`);
        }
        const created = grantView(await tx.capabilityGrant.create({ data: { workspaceId, capability, teamId, userId: memberId, scope, createdById: userId }, select: grantSelect }));
        await recordGrant(tx, "CAPABILITY_GRANTED", workspaceId, userId, created, context);
        return created;
      });
      await announce(workspaceId, userId);
      return view;
    } catch (error) {
      // The member left, or the team went, while the grant was being written.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") throw new AppError("BAD_REQUEST", "That team or person is no longer in this workspace.");
      throw error;
    }
  },

  async removeGrant(userId: string, input: { grantId: string }, context: PermissionsContext): Promise<{ success: true }> {
    const grant = await prisma.capabilityGrant.findUnique({ where: { id: input.grantId }, select: { workspaceId: true } });
    // Whether a grant exists is not told to people outside its workspace.
    if (!grant || !(await getMembershipRole(grant.workspaceId, userId))) throw new AppError("NOT_FOUND", "Grant not found.");
    const { workspaceId } = grant;
    await requireWorkspaceAction(workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_SECURITY, context.requestId);
    await prisma.$transaction(async (tx) => {
      await lockForOwner(tx, workspaceId, userId);
      const row = await tx.capabilityGrant.findUnique({ where: { id: input.grantId }, select: grantSelect });
      if (!row) throw new AppError("NOT_FOUND", "Grant not found.");
      await tx.capabilityGrant.delete({ where: { id: input.grantId } });
      await recordGrant(tx, "CAPABILITY_REVOKED", workspaceId, userId, grantView(row), context);
    });
    await announce(workspaceId, userId);
    return { success: true };
  },

  // FR-19, "What can this person do?": managers for any full member, anyone for themselves.
  async explain(userId: string, input: { workspaceId: string; userId: string }): Promise<CapabilityExplain> {
    const role = await getMembershipRole(input.workspaceId, userId);
    if (!role) throw new AppError("NOT_FOUND", "Workspace not found.");
    if (input.userId !== userId) {
      if (role === "MEMBER") throw new AppError("FORBIDDEN", "Only admins and the owner can see what someone else can do.");
      if (!(await getMembershipRole(input.workspaceId, input.userId))) throw new AppError("NOT_FOUND", "That person isn't a member of this workspace.");
    }
    return capabilitySet(input.workspaceId, input.userId);
  },
};

async function recordGrant(tx: Tx, action: "CAPABILITY_GRANTED" | "CAPABILITY_REVOKED", workspaceId: string, userId: string, grant: CapabilityGrantView, context: PermissionsContext) {
  await recordAudit(tx, {
    workspaceId,
    actor: { type: "USER", userId, label: await memberLabel(tx, userId), role: "OWNER" },
    action,
    target: grant.target.kind === "team" ? { type: "TEAM", id: grant.target.teamId, label: targetLabel(grant) } : { type: "USER", id: grant.target.userId, label: targetLabel(grant) },
    details: { capability: grant.capability, capabilityLabel: CAPABILITY_BY_KEY[grant.capability].label, scope: grant.scope, grantId: grant.id },
    client: context.client,
  });
}
