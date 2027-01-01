import type { WorkspaceRole } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { requireCapability } from "../enterprise/capabilities";
import { isFullRole, type FullRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { isHeld } from "../two-step/context";
import { recordPermissionDenied } from "../observability/security-events";
import { ACTION_CAPABILITY, canPerformWorkspaceAction, type WorkspaceAction } from "./workspace.permissions";

type DenialRecorder = typeof recordPermissionDenied;

// The caller's full role, or null for a non-member and for a guest (H7 FR-2):
// every caller that is not explicitly guest-aware treats a guest exactly like
// a non-member. Guest-aware code uses getAccessRole (server/enterprise/membership.ts).
// The person asking is a non-member too while required two-step holds them (FR-84).
export async function getMembershipRole(workspaceId: string, userId: string): Promise<FullRole | null> {
  if (isHeld(workspaceId, userId)) return null;
  const membership = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId,
        userId,
      },
    },
    select: {
      role: true,
    },
  });
  return isFullRole(membership?.role) ? membership.role : null;
}

// Loads the caller's role and enforces the permission matrix. Each domain passes
// its own denial recorder so its security counters keep their meaning.
// Capability-backed actions (ACTION_CAPABILITY) are checked through the
// workspace's policy and grants (H7 FR-17); with no policy rows the result
// equals the matrix.
export async function requireWorkspaceAction(
  workspaceId: string,
  userId: string,
  action: WorkspaceAction,
  requestId: string,
  recordDenied: DenialRecorder = recordPermissionDenied,
): Promise<FullRole> {
  const capability = ACTION_CAPABILITY[action];
  if (capability) {
    const { role } = await requireCapability(workspaceId, userId, capability, requestId, { recordDenied, action });
    return role;
  }

  const role = await getMembershipRole(workspaceId, userId);
  if (!role) {
    await recordDenied({
      requestId,
      userId,
      workspaceId,
      action,
      reason: "not_workspace_member",
      timestamp: new Date().toISOString(),
    });
    throw new AppError("FORBIDDEN", "You are not a member of this workspace.");
  }

  if (!canPerformWorkspaceAction(role, action)) {
    await recordDenied({
      requestId,
      userId,
      workspaceId,
      action,
      reason: `role_${role.toLowerCase()}_not_allowed`,
      timestamp: new Date().toISOString(),
    });
    throw new AppError("FORBIDDEN", "Insufficient permissions for this action.");
  }

  return role;
}

export type { WorkspaceRole };
