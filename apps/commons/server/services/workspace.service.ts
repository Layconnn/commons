import type { WorkspaceRole } from "../../app/generated/prisma/client";
import type {
  AddWorkspaceMemberInput,
  AddWorkspaceMemberByUsernameInput,
  CreateWorkspaceInput,
  DeleteWorkspaceInput,
  GetWorkspaceByIdInput,
  ListWorkspaceMembersInput,
  ListWorkspacesInput,
  RemoveWorkspaceMemberInput,
  ResolveWorkspaceMemberCandidateInput,
  SearchMentionMembersInput,
  LeaveWorkspaceInput,
  TransferWorkspaceOwnershipInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberRoleInput,
} from "@repo/validators/workspace";
import { Prisma } from "../../app/generated/prisma/client";

import { redisCache } from "../cache/redis";
import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import {
  recordOwnershipTransfer,
  recordPermissionEscalationAttempt,
  recordWorkspacePermissionAudit,
} from "../observability/security-events";
import { memberLabel, recordActivity } from "./activity.service";
import { withdrawReviewsForMember } from "./decision-review.service";
import { clearOwnerForMember } from "./decision-record";
import { afterMemberLeft, ensureGeneralChannel, joinDefaultChannels } from "./conversation-membership";
import { pagesAfterMemberLeft } from "../pages/page-membership";
import { workAfterMemberLeft } from "../work/work-membership";
import { deleteMemberCache } from "../ai/cache";
import { getMembershipRole, requireWorkspaceAction } from "./workspace.access";
import {
  WORKSPACE_ACTIONS,
  type WorkspaceAction,
  assertCanAssignRoleOnAddMember,
  assertCanRemoveMember,
  assertCanUpdateMemberRole,
  assertExactlyOneOwner,
} from "./workspace.permissions";
import { toPaginatedResult, type PaginatedResult } from "../../src/common/utils/pagination";
import { emitLive } from "../live/publish";
import { fullMemberWhere, getAccessRole, type FullRole } from "../enterprise/membership";
import { bumpCapabilityVersion } from "../enterprise/capabilities";
import { queueWorkspaceExportFiles } from "../data/export-cleanup";
import { isHeld } from "../two-step/context";
import { requireTwoStepOfNextOwner } from "../two-step/locks";

const WORKSPACE_TTL_SECONDS = 120;
const WORKSPACE_LIST_TTL_SECONDS = 60;
const MEMBER_LIST_TTL_SECONDS = 60;

function userWorkspacesCacheKey(userId: string, cursor: string | undefined, take: number): string {
  return `user:${userId}:workspaces:v2:${cursor ?? "start"}:${take}`;
}

function workspaceByIdCacheKey(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

function membersCacheKey(workspaceId: string, cursor: string | undefined, take: number, guests: boolean): string {
  return `workspace:${workspaceId}:members:v4:${guests ? "guests" : "full"}:${cursor ?? "start"}:${take}`;
}

type MembershipRoleRecord = {
  role: FullRole;
};

type WorkspaceOwnerState = {
  ownerId: string;
  members: Array<{
    userId: string;
    role: WorkspaceRole;
  }>;
};

type RequestContext = {
  requestId: string;
};

async function requireRoleForAction(
  workspaceId: string,
  userId: string,
  action: WorkspaceAction,
  requestId: string,
): Promise<MembershipRoleRecord> {
  return { role: await requireWorkspaceAction(workspaceId, userId, action, requestId) };
}

async function readWorkspaceOwnerState(workspaceId: string, dbClient: typeof prisma): Promise<WorkspaceOwnerState> {
  const workspace = await dbClient.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      ownerId: true,
      members: {
        where: { role: "OWNER" },
        select: {
          userId: true,
          role: true,
        },
      },
    },
  });

  if (!workspace) {
    throw new AppError("NOT_FOUND", "Workspace not found.");
  }

  return workspace;
}

async function enforceOwnerInvariant(workspaceId: string, dbClient: typeof prisma): Promise<void> {
  const ownerState = await readWorkspaceOwnerState(workspaceId, dbClient);
  assertExactlyOneOwner(ownerState.members.map((member) => member.role));

  if (ownerState.members[0]?.userId !== ownerState.ownerId) {
    throw new AppError("INTERNAL", "Workspace owner invariant violated.");
  }
}

export async function invalidateWorkspaceCache(workspaceId: string): Promise<void> {
  await redisCache.del(workspaceByIdCacheKey(workspaceId));
  await redisCache.delByPattern(`workspace:${workspaceId}:members:*`);
}

// Every member's cached workspace list, after a rename or a deletion
// (workspace settings PRD, FR-2 and FR-7).
export async function invalidateMemberWorkspaceLists(userIds: string[]): Promise<void> {
  for (const userId of new Set(userIds)) await invalidateUserWorkspaceLists(userId);
}

export async function invalidateUserWorkspaceLists(userId: string): Promise<void> {
  await redisCache.delByPattern(`user:${userId}:workspaces:*`);
}

// After someone joins outside this service (an invite link).
export async function invalidateMembershipCaches(workspaceId: string, userId: string): Promise<void> {
  await invalidateWorkspaceCache(workspaceId);
  await invalidateUserWorkspaceLists(userId);
}

// What removing anyone from a workspace does, in the caller's transaction:
// the membership row (its conversations, page editorships, teams, guest and
// capability grants go with it by cascade), then everything that names them.
// Shared by removal, leaving, guest removal (H7 row 4), SCIM deactivation (row
// 10) and the sweep. actor.userId is null for SCIM and Commons itself. The
// caller checks permission first and calls afterMemberRemoved after commit.
export async function removeMemberCore(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  actor: { userId: string | null; label: string },
  options: { previousRole: WorkspaceRole; left?: boolean; reason?: string },
): Promise<{ label: string }> {
  const label = await memberLabel(tx, userId);
  // Never the owner, whatever the caller read before this transaction.
  const { count } = await tx.workspaceMember.deleteMany({ where: { workspaceId, userId, role: { not: "OWNER" } } });
  if (count !== 1) throw new AppError("NOT_FOUND", options.left ? "Workspace not found." : "Workspace member not found.");
  // Open review requests and decision ownership leave with the member
  // (decision reviews, FR-7; signature depth, FR-20).
  await withdrawReviewsForMember(tx, workspaceId, userId, actor);
  await clearOwnerForMember(tx, workspaceId, userId);
  // Conversations, scheduled messages and reminders there (real time FR-67).
  await afterMemberLeft(tx, workspaceId, userId);
  // Pages they owned lose their owner and verification (knowledge FR-63, FR-73).
  await pagesAfterMemberLeft(tx, workspaceId, userId);
  // Open tasks lose them as assignee; projects lose them as lead (work FR-79).
  await workAfterMemberLeft(tx, workspaceId, userId);
  // Their cached AI output for the workspace goes with them (intelligence FR-48).
  await deleteMemberCache(tx, workspaceId, userId);
  await recordActivity(tx, {
    workspaceId,
    actorUserId: actor.userId,
    actorLabel: actor.label,
    kind: "MEMBER_REMOVED",
    subjectType: "MEMBER",
    subjectId: userId,
    summary: { member: label, previousRole: options.previousRole, ...(options.left ? { left: true } : {}), ...(options.reason ? { reason: options.reason } : {}) },
  });
  return { label };
}

// The caches a removal leaves stale; call after removeMemberCore's transaction commits.
export async function afterMemberRemoved(workspaceId: string, userId: string): Promise<void> {
  await invalidateMembershipCaches(workspaceId, userId);
  await bumpCapabilityVersion(workspaceId);
}

// A workspace that waits for the person's two-step sign-in stays in their
// list, marked, so they can find it (H7 FR-82). Never cached: the rule and
// their two-step count at once.
function withTwoStepNeeded<T extends { workspaceId: string }>(userId: string, page: PaginatedResult<T>): PaginatedResult<T & { twoStepNeeded: boolean }> {
  return { ...page, items: page.items.map((item) => ({ ...item, twoStepNeeded: isHeld(item.workspaceId, userId) })) };
}

export const workspaceService = {
  async create(userId: string, input: CreateWorkspaceInput, context: RequestContext) {
    try {
      const workspace = await prisma.$transaction(async (tx) => {
        const createdWorkspace = await tx.workspace.create({
          data: {
            name: input.name,
            slug: input.slug,
            ownerId: userId,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            ownerId: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await tx.workspaceMember.create({
          data: {
            workspaceId: createdWorkspace.id,
            userId,
            role: "OWNER",
          },
        });
        // Every workspace starts with #general (real time FR-8).
        await ensureGeneralChannel(tx, createdWorkspace.id, userId);

        await enforceOwnerInvariant(createdWorkspace.id, tx as unknown as typeof prisma);
        await recordActivity(tx, {
          workspaceId: createdWorkspace.id,
          actorUserId: userId,
          kind: "WORKSPACE_CREATED",
          subjectType: "WORKSPACE",
          subjectId: createdWorkspace.id,
          summary: { name: createdWorkspace.name },
        });
        return createdWorkspace;
      });

      await invalidateUserWorkspaceLists(userId);
      await redisCache.setJSON(workspaceByIdCacheKey(workspace.id), workspace, WORKSPACE_TTL_SECONDS);

      return workspace;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError("CONFLICT", "Workspace slug is already in use.", { cause: error });
      }
      throw error;
    }
  },

  async listForUser(userId: string, input: ListWorkspacesInput, context: RequestContext) {
    const cacheKey = userWorkspacesCacheKey(userId, input.cursor, input.take);
    const cached = await redisCache.getJSON<
      PaginatedResult<{ id: string; workspaceId: string; name: string; slug: string; role: WorkspaceRole; guest: boolean; createdAt: Date }>
    >(cacheKey);
    if (cached) {
      return withTwoStepNeeded(userId, cached);
    }

    // Guest workspaces are listed too, marked, for the switcher (H7 FR-20).
    const rows = await prisma.workspaceMember.findMany({
      where: {
        userId,
      },
      take: input.take + 1,
      skip: input.cursor ? 1 : 0,
      cursor: input.cursor ? { id: input.cursor } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        role: true,
        createdAt: true,
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
    });

    const flattened = rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace.id,
      role: row.role,
      guest: row.role === "GUEST",
      createdAt: row.createdAt,
      name: row.workspace.name,
      slug: row.workspace.slug,
    }));

    const paginated = toPaginatedResult(flattened, input.take);
    await redisCache.setJSON(cacheKey, paginated, WORKSPACE_LIST_TTL_SECONDS);

    return withTwoStepNeeded(userId, paginated);
  },

  async getById(userId: string, input: GetWorkspaceByIdInput, context: RequestContext) {
    const membership = await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, context.requestId);

    const cacheKey = workspaceByIdCacheKey(input.workspaceId);
    const cached = await redisCache.getJSON<{
      id: string;
      name: string;
      slug: string;
      ownerId: string;
      createdAt: Date;
      updatedAt: Date;
    }>(cacheKey);
    if (cached) {
      return { ...cached, viewerRole: membership.role };
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: input.workspaceId },
      select: {
        id: true,
        name: true,
        slug: true,
        ownerId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!workspace) {
      throw new AppError("NOT_FOUND", "Workspace not found.");
    }

    await redisCache.setJSON(cacheKey, workspace, WORKSPACE_TTL_SECONDS);
    return { ...workspace, viewerRole: membership.role };
  },

  async update(userId: string, input: UpdateWorkspaceInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.UPDATE_WORKSPACE, context.requestId);

    try {
      const updated = await prisma.$transaction(async (tx) => {
        const before = await tx.workspace.findUnique({ where: { id: input.workspaceId }, select: { name: true, slug: true } });
        const changed = await tx.workspace.update({
          where: { id: input.workspaceId },
          data: {
            name: input.name,
            slug: input.slug,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            ownerId: true,
            createdAt: true,
            updatedAt: true,
          },
        });
        await recordActivity(tx, {
          workspaceId: changed.id,
          actorUserId: userId,
          kind: "WORKSPACE_UPDATED",
          subjectType: "WORKSPACE",
          subjectId: changed.id,
          summary: { name: changed.name, slug: changed.slug, previousName: before?.name ?? null, previousSlug: before?.slug ?? null },
        });
        return changed;
      });

      // The new name shows in every member's sidebar and switcher.
      const members = await prisma.workspaceMember.findMany({ where: { workspaceId: input.workspaceId }, select: { userId: true } });
      await invalidateWorkspaceCache(input.workspaceId);
      await invalidateMemberWorkspaceLists([userId, ...members.map((member) => member.userId)]);

      return updated;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError("CONFLICT", "Workspace slug is already in use.", { cause: error });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new AppError("NOT_FOUND", "Workspace not found.", { cause: error });
      }
      throw error;
    }
  },

  // Workspace settings PRD, FR-6 and FR-7: owner only, after typing the
  // name. Discussions, decisions and files go with it (files leave storage
  // through the daily clean-up queue), and it disappears for every member.
  async remove(userId: string, input: DeleteWorkspaceInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.TRANSFER_OWNERSHIP, context.requestId);

    const workspace = await prisma.workspace.findUnique({ where: { id: input.workspaceId }, select: { name: true } });
    if (!workspace) throw new AppError("NOT_FOUND", "Workspace not found.");
    if (input.confirmName.trim() !== workspace.name) {
      throw new AppError("BAD_REQUEST", "Type the workspace's name exactly to delete it.");
    }
    const members = await prisma.workspaceMember.findMany({ where: { workspaceId: input.workspaceId }, select: { userId: true } });

    try {
      await prisma.$transaction(async (tx) => {
        await queueWorkspaceExportFiles(tx, input.workspaceId);
        await tx.workspace.delete({ where: { id: input.workspaceId } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new AppError("NOT_FOUND", "Workspace not found.", { cause: error });
      }
      throw error;
    }

    await invalidateWorkspaceCache(input.workspaceId);
    await redisCache.delByPattern(`workspace:${input.workspaceId}:*`);
    await invalidateMemberWorkspaceLists([userId, ...members.map((member) => member.userId)]);
    emitLive({ k: "workspace.deleted", w: input.workspaceId, by: userId });

    return { success: true as const };
  },

  async listMembers(userId: string, input: ListWorkspaceMembersInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.LIST_MEMBERS, context.requestId);

    // Guests are never in the member list; the Guests page asks for them alone
    // (H7 FR-2, FR-26), which takes INVITE_GUESTS.
    const guests = input.guests === true;
    if (guests) await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.INVITE_GUESTS, context.requestId);
    const cacheKey = membersCacheKey(input.workspaceId, input.cursor, input.take, guests);
    const cached = await redisCache.getJSON<
      PaginatedResult<{ id: string; userId: string; role: WorkspaceRole; guest: boolean; createdAt: Date; user: { id: string; name: string | null; username: string; avatarKey?: string | null } }>
    >(cacheKey);
    if (cached) {
      return cached;
    }

    const rows = await prisma.workspaceMember.findMany({
      where: guests ? { workspaceId: input.workspaceId, role: "GUEST" } : fullMemberWhere(input.workspaceId),
      take: input.take + 1,
      skip: input.cursor ? 1 : 0,
      cursor: input.cursor ? { id: input.cursor } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        userId: true,
        role: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            name: true,
            username: true,
            avatarKey: true,
          },
        },
      },
    });

    const paginated = toPaginatedResult(rows.map((row) => ({ ...row, guest: row.role === "GUEST" })), input.take);
    await redisCache.setJSON(cacheKey, paginated, MEMBER_LIST_TTL_SECONDS);

    return paginated;
  },

  async searchMentionMembers(userId: string, input: SearchMentionMembersInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, context.requestId);

    const query = input.query.toLowerCase();
    const rows = await prisma.workspaceMember.findMany({
      where: {
        ...fullMemberWhere(input.workspaceId),
        userId: { not: userId },
        ...(query ? {
          user: {
            OR: [
              { username: { contains: query } },
              { name: { contains: query, mode: "insensitive" as const } },
            ],
          },
        } : {}),
      },
      orderBy: [{ user: { username: "asc" } }],
      take: 8,
      select: {
        user: { select: { id: true, name: true, username: true, avatarKey: true } },
      },
    });

    return rows.map(({ user }) => user);
  },

  async resolveMemberCandidate(actorUserId: string, input: ResolveWorkspaceMemberCandidateInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, actorUserId, WORKSPACE_ACTIONS.ADD_MEMBER, context.requestId);

    const user = await prisma.user.findUnique({
      where: { username: input.username },
      select: { id: true, name: true, username: true, avatarKey: true },
    });
    if (!user) return { status: "unavailable" as const };

    // A guest has a membership row too: they become a member from the Guests page (H7 FR-26).
    const existing = await getAccessRole(prisma, input.workspaceId, user.id);
    if (existing) return { status: "already_member" as const };

    return { status: "ready" as const, user: { name: user.name, username: user.username } };
  },

  async addMemberByUsername(actorUserId: string, input: AddWorkspaceMemberByUsernameInput, context: RequestContext) {
    await requireRoleForAction(input.workspaceId, actorUserId, WORKSPACE_ACTIONS.ADD_MEMBER, context.requestId);

    const user = await prisma.user.findUnique({
      where: { username: input.username },
      select: { id: true },
    });
    if (!user) throw new AppError("NOT_FOUND", "Account is unavailable.");

    return workspaceService.addMember(actorUserId, {
      workspaceId: input.workspaceId,
      userId: user.id,
      role: input.role,
    }, context);
  },

  async addMember(actorUserId: string, input: AddWorkspaceMemberInput, context: RequestContext) {
    const actor = await requireRoleForAction(input.workspaceId, actorUserId, WORKSPACE_ACTIONS.ADD_MEMBER, context.requestId);
    if (input.role === "OWNER") {
      await recordPermissionEscalationAttempt({
        requestId: context.requestId,
        userId: actorUserId,
        workspaceId: input.workspaceId,
        attemptedRole: "OWNER",
        timestamp: new Date().toISOString(),
      });
    }
    assertCanAssignRoleOnAddMember(actor.role, input.role, true);

    try {
      // The owner check runs in the same transaction so a violation rolls the change back.
      const membership = await prisma.$transaction(async (tx) => {
        const created = await tx.workspaceMember.create({
          data: {
            workspaceId: input.workspaceId,
            userId: input.userId,
            role: input.role,
          },
          select: {
            id: true,
            workspaceId: true,
            userId: true,
            role: true,
            createdAt: true,
            updatedAt: true,
          },
        });
        await enforceOwnerInvariant(input.workspaceId, tx as unknown as typeof prisma);
        // New members join #general (real time FR-8).
        await joinDefaultChannels(tx, input.workspaceId, input.userId);
        await recordActivity(tx, {
          workspaceId: input.workspaceId,
          actorUserId,
          kind: "MEMBER_ADDED",
          subjectType: "MEMBER",
          subjectId: input.userId,
          summary: { member: await memberLabel(tx, input.userId), role: input.role },
        });
        return created;
      });

      await invalidateWorkspaceCache(input.workspaceId);
      await invalidateUserWorkspaceLists(input.userId);
      await invalidateUserWorkspaceLists(actorUserId);
      await recordWorkspacePermissionAudit({
        operation: "addMember",
        requestId: context.requestId,
        actorUserId,
        workspaceId: input.workspaceId,
        targetUserId: input.userId,
        oldRole: null,
        newRole: input.role,
        timestamp: new Date().toISOString(),
      });

      return membership;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError("CONFLICT", "User is already a member of this workspace.", { cause: error });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new AppError("BAD_REQUEST", "User or workspace does not exist.", { cause: error });
      }
      throw error;
    }
  },

  async updateMemberRole(actorUserId: string, input: UpdateWorkspaceMemberRoleInput, context: RequestContext) {
    const actor = await requireRoleForAction(
      input.workspaceId,
      actorUserId,
      WORKSPACE_ACTIONS.UPDATE_MEMBER_ROLE,
      context.requestId,
    );

    const targetRole = await getMembershipRole(input.workspaceId, input.userId);
    if (!targetRole) {
      throw new AppError("NOT_FOUND", "Workspace member not found.");
    }

    if (input.role === "OWNER") {
      await recordPermissionEscalationAttempt({
        requestId: context.requestId,
        userId: actorUserId,
        workspaceId: input.workspaceId,
        attemptedRole: "OWNER",
        timestamp: new Date().toISOString(),
      });
    }
    assertCanUpdateMemberRole(actor.role, targetRole, input.role);

    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.workspaceMember.update({
        where: {
          workspaceId_userId: {
            workspaceId: input.workspaceId,
            userId: input.userId,
          },
        },
        data: {
          role: input.role,
        },
        select: {
          id: true,
          workspaceId: true,
          userId: true,
          role: true,
          updatedAt: true,
        },
      });
      await enforceOwnerInvariant(input.workspaceId, tx as unknown as typeof prisma);
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId,
        kind: "MEMBER_ROLE_CHANGED",
        subjectType: "MEMBER",
        subjectId: input.userId,
        summary: { member: await memberLabel(tx, input.userId), previousRole: targetRole, role: input.role },
      });
      return changed;
    });

    await invalidateWorkspaceCache(input.workspaceId);
    await invalidateUserWorkspaceLists(input.userId);
    await invalidateUserWorkspaceLists(actorUserId);
    await bumpCapabilityVersion(input.workspaceId);
    await recordWorkspacePermissionAudit({
      operation: "updateMemberRole",
      requestId: context.requestId,
      actorUserId,
      workspaceId: input.workspaceId,
      targetUserId: input.userId,
      oldRole: targetRole,
      newRole: input.role,
      timestamp: new Date().toISOString(),
    });

    return updated;
  },

  async removeMember(actorUserId: string, input: RemoveWorkspaceMemberInput, context: RequestContext) {
    const actor = await requireRoleForAction(
      input.workspaceId,
      actorUserId,
      WORKSPACE_ACTIONS.REMOVE_MEMBER,
      context.requestId,
    );
    const targetRole = await getMembershipRole(input.workspaceId, input.userId);

    if (!targetRole) {
      throw new AppError("NOT_FOUND", "Workspace member not found.");
    }

    assertCanRemoveMember(actor.role, targetRole);

    await prisma.$transaction(async (tx) => {
      await removeMemberCore(tx, input.workspaceId, input.userId, { userId: actorUserId, label: await memberLabel(tx, actorUserId) }, { previousRole: targetRole });
      await enforceOwnerInvariant(input.workspaceId, tx as unknown as typeof prisma);
    });

    await afterMemberRemoved(input.workspaceId, input.userId);
    await invalidateUserWorkspaceLists(actorUserId);
    await recordWorkspacePermissionAudit({
      operation: "removeMember",
      requestId: context.requestId,
      actorUserId,
      workspaceId: input.workspaceId,
      targetUserId: input.userId,
      oldRole: targetRole,
      newRole: null,
      timestamp: new Date().toISOString(),
    });

    return { success: true as const };
  },

  // Settings PRD, FR-14. A member or admin leaves on their own; an owner
  // transfers ownership first. Recorded as a removal the person made of
  // themselves, so the activity feed reads "left the workspace".
  async leave(userId: string, input: LeaveWorkspaceInput, context: RequestContext) {
    // Guests leave too (H7 FR-22): their grants go with the membership.
    const role = (await getAccessRole(prismaTx, input.workspaceId, userId))?.role ?? null;
    if (!role) {
      throw new AppError("NOT_FOUND", "Workspace not found.");
    }
    if (role === "OWNER") {
      throw new AppError("CONFLICT", "Transfer ownership before leaving this workspace.");
    }

    await prisma.$transaction(async (tx) => {
      const label = await memberLabel(tx, userId);
      await removeMemberCore(tx, input.workspaceId, userId, { userId, label }, { previousRole: role, left: true });
      // Commons no longer opens on a workspace you've left.
      await tx.userPreference.updateMany({ where: { userId, defaultWorkspaceId: input.workspaceId }, data: { defaultWorkspaceId: null } });
      await tx.userPreference.updateMany({ where: { userId, lastWorkspaceId: input.workspaceId }, data: { lastWorkspaceId: null } });
    });

    await afterMemberRemoved(input.workspaceId, userId);
    if (role === "GUEST") emitLive({ k: "guest.changed", w: input.workspaceId, u: userId, by: userId });
    await recordWorkspacePermissionAudit({
      operation: "leave",
      requestId: context.requestId,
      actorUserId: userId,
      workspaceId: input.workspaceId,
      targetUserId: userId,
      oldRole: role,
      newRole: null,
      timestamp: new Date().toISOString(),
    });

    return { success: true as const };
  },

  async transferOwnership(actorUserId: string, input: TransferWorkspaceOwnershipInput, context: RequestContext) {
    const actor = await requireRoleForAction(
      input.workspaceId,
      actorUserId,
      WORKSPACE_ACTIONS.TRANSFER_OWNERSHIP,
      context.requestId,
    );

    if (actor.role !== "OWNER") {
      throw new AppError("FORBIDDEN", "Only workspace owner can transfer ownership.");
    }

    if (actorUserId === input.newOwnerUserId) {
      throw new AppError("BAD_REQUEST", "New owner must be different from current owner.");
    }

    const targetRole = await getMembershipRole(input.workspaceId, input.newOwnerUserId);
    if (!targetRole) {
      throw new AppError("NOT_FOUND", "Target member not found in workspace.");
    }

    // An account waiting to be erased can't take a workspace on (settings PRD, FR-19).
    const newOwner = await prisma.user.findUnique({ where: { id: input.newOwnerUserId }, select: { closedAt: true } });
    if (newOwner?.closedAt) {
      throw new AppError("CONFLICT", "That member has closed their account.");
    }

    await prisma.$transaction(async (tx) => {
      // An owner can always open their own workspace (H7 FR-86): while it
      // requires two-step, the next owner needs it on.
      await requireTwoStepOfNextOwner(tx, input.workspaceId, input.newOwnerUserId);
      await tx.workspaceMember.update({
        where: {
          workspaceId_userId: {
            workspaceId: input.workspaceId,
            userId: actorUserId,
          },
        },
        data: {
          role: "ADMIN",
        },
      });

      await tx.workspaceMember.update({
        where: {
          workspaceId_userId: {
            workspaceId: input.workspaceId,
            userId: input.newOwnerUserId,
          },
        },
        data: {
          role: "OWNER",
        },
      });

      await tx.workspace.update({
        where: { id: input.workspaceId },
        data: { ownerId: input.newOwnerUserId },
      });

      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId,
        kind: "OWNERSHIP_TRANSFERRED",
        subjectType: "MEMBER",
        subjectId: input.newOwnerUserId,
        summary: { member: await memberLabel(tx, input.newOwnerUserId), previousRole: targetRole },
      });
      await enforceOwnerInvariant(input.workspaceId, tx as unknown as typeof prisma);
    });

    await invalidateWorkspaceCache(input.workspaceId);
    await invalidateUserWorkspaceLists(actorUserId);
    await invalidateUserWorkspaceLists(input.newOwnerUserId);
    await bumpCapabilityVersion(input.workspaceId);
    await recordWorkspacePermissionAudit({
      operation: "transferOwnership",
      requestId: context.requestId,
      actorUserId,
      workspaceId: input.workspaceId,
      targetUserId: input.newOwnerUserId,
      oldRole: targetRole,
      newRole: "OWNER",
      timestamp: new Date().toISOString(),
    });
    await recordOwnershipTransfer({
      requestId: context.requestId,
      actorUserId,
      workspaceId: input.workspaceId,
      fromOwnerUserId: actorUserId,
      toOwnerUserId: input.newOwnerUserId,
      timestamp: new Date().toISOString(),
    });

    return { success: true as const };
  },
};
