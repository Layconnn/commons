import type { WorkspaceRole } from "../../app/generated/prisma/client";

import type { CapabilityKey } from "../../lib/enterprise/capabilities";
import { AppError } from "../errors/app-error";

export const WORKSPACE_ACTIONS = {
  READ: "read",
  CREATE_DISCUSSION: "create_discussion",
  READ_DISCUSSION: "read_discussion",
  MANAGE_DISCUSSION: "manage_discussion",
  CREATE_COMMENT: "create_comment",
  DELETE_COMMENT: "delete_comment",
  MANAGE_COMMENT: "manage_comment",
  CREATE_DECISION: "create_decision",
  MANAGE_DECISION: "manage_decision",
  UPDATE_WORKSPACE: "update_workspace",
  LIST_MEMBERS: "list_members",
  ADD_MEMBER: "add_member",
  UPDATE_MEMBER_ROLE: "update_member_role",
  REMOVE_MEMBER: "remove_member",
  TRANSFER_OWNERSHIP: "transfer_ownership",
  // Enterprise (H7 TDD, Foundation): the remaining capabilities as actions.
  // requireWorkspaceAction checks every action in ACTION_CAPABILITY through
  // the workspace's policy and grants (server/enterprise/capabilities.ts);
  // the matrix below is their default, which equals the policy with no rows.
  FINALIZE_DECISION: "finalize_decision",
  CREATE_CHANNEL: "create_channel",
  CREATE_PAGE: "create_page",
  INVITE_GUESTS: "invite_guests",
  MANAGE_TEAMS: "manage_teams",
  USE_API: "use_api",
  VIEW_AUDIT_LOG: "view_audit_log",
  MANAGE_INTEGRATIONS: "manage_integrations",
  IMPORT_DATA: "import_data",
  EXPORT_WORKSPACE: "export_workspace",
  // Owner only, never a capability: the policy and grants, domains, SSO, SCIM, retention.
  MANAGE_SECURITY: "manage_security",
} as const;

export type WorkspaceAction = (typeof WORKSPACE_ACTIONS)[keyof typeof WORKSPACE_ACTIONS];

// Actions backed by a capability (H7 FR-17). ADD_MEMBER covers invite links
// too; CREATE_CHANNEL follows the workspace's channel setting.
export const ACTION_CAPABILITY: Partial<Record<WorkspaceAction, CapabilityKey>> = {
  [WORKSPACE_ACTIONS.CREATE_DISCUSSION]: "CREATE_DISCUSSION",
  [WORKSPACE_ACTIONS.CREATE_DECISION]: "PROPOSE_DECISION",
  [WORKSPACE_ACTIONS.ADD_MEMBER]: "INVITE_MEMBERS",
  [WORKSPACE_ACTIONS.FINALIZE_DECISION]: "FINALIZE_DECISION",
  [WORKSPACE_ACTIONS.CREATE_CHANNEL]: "CREATE_CHANNEL",
  [WORKSPACE_ACTIONS.CREATE_PAGE]: "CREATE_PAGE",
  [WORKSPACE_ACTIONS.INVITE_GUESTS]: "INVITE_GUESTS",
  [WORKSPACE_ACTIONS.MANAGE_TEAMS]: "MANAGE_TEAMS",
  [WORKSPACE_ACTIONS.USE_API]: "USE_API",
  [WORKSPACE_ACTIONS.VIEW_AUDIT_LOG]: "VIEW_AUDIT_LOG",
  [WORKSPACE_ACTIONS.MANAGE_INTEGRATIONS]: "MANAGE_INTEGRATIONS",
  [WORKSPACE_ACTIONS.IMPORT_DATA]: "IMPORT_DATA",
  [WORKSPACE_ACTIONS.EXPORT_WORKSPACE]: "EXPORT_WORKSPACE",
};

export const WORKSPACE_PERMISSIONS: Record<WorkspaceRole, ReadonlyArray<WorkspaceAction>> = {
  MEMBER: [
    WORKSPACE_ACTIONS.READ,
    WORKSPACE_ACTIONS.CREATE_DISCUSSION,
    WORKSPACE_ACTIONS.READ_DISCUSSION,
    WORKSPACE_ACTIONS.CREATE_COMMENT,
    WORKSPACE_ACTIONS.DELETE_COMMENT,
    WORKSPACE_ACTIONS.CREATE_DECISION,
    WORKSPACE_ACTIONS.CREATE_CHANNEL,
    WORKSPACE_ACTIONS.CREATE_PAGE,
    WORKSPACE_ACTIONS.USE_API,
  ],
  ADMIN: [
    WORKSPACE_ACTIONS.READ,
    WORKSPACE_ACTIONS.CREATE_DISCUSSION,
    WORKSPACE_ACTIONS.READ_DISCUSSION,
    WORKSPACE_ACTIONS.MANAGE_DISCUSSION,
    WORKSPACE_ACTIONS.CREATE_COMMENT,
    WORKSPACE_ACTIONS.DELETE_COMMENT,
    WORKSPACE_ACTIONS.MANAGE_COMMENT,
    WORKSPACE_ACTIONS.CREATE_DECISION,
    WORKSPACE_ACTIONS.MANAGE_DECISION,
    WORKSPACE_ACTIONS.UPDATE_WORKSPACE,
    WORKSPACE_ACTIONS.LIST_MEMBERS,
    WORKSPACE_ACTIONS.ADD_MEMBER,
    WORKSPACE_ACTIONS.REMOVE_MEMBER,
    WORKSPACE_ACTIONS.FINALIZE_DECISION,
    WORKSPACE_ACTIONS.CREATE_CHANNEL,
    WORKSPACE_ACTIONS.CREATE_PAGE,
    WORKSPACE_ACTIONS.INVITE_GUESTS,
    WORKSPACE_ACTIONS.MANAGE_TEAMS,
    WORKSPACE_ACTIONS.USE_API,
    WORKSPACE_ACTIONS.VIEW_AUDIT_LOG,
    WORKSPACE_ACTIONS.MANAGE_INTEGRATIONS,
    WORKSPACE_ACTIONS.IMPORT_DATA,
  ],
  OWNER: [
    WORKSPACE_ACTIONS.READ,
    WORKSPACE_ACTIONS.CREATE_DISCUSSION,
    WORKSPACE_ACTIONS.READ_DISCUSSION,
    WORKSPACE_ACTIONS.MANAGE_DISCUSSION,
    WORKSPACE_ACTIONS.CREATE_COMMENT,
    WORKSPACE_ACTIONS.DELETE_COMMENT,
    WORKSPACE_ACTIONS.MANAGE_COMMENT,
    WORKSPACE_ACTIONS.CREATE_DECISION,
    WORKSPACE_ACTIONS.MANAGE_DECISION,
    WORKSPACE_ACTIONS.UPDATE_WORKSPACE,
    WORKSPACE_ACTIONS.LIST_MEMBERS,
    WORKSPACE_ACTIONS.ADD_MEMBER,
    WORKSPACE_ACTIONS.UPDATE_MEMBER_ROLE,
    WORKSPACE_ACTIONS.REMOVE_MEMBER,
    WORKSPACE_ACTIONS.TRANSFER_OWNERSHIP,
    WORKSPACE_ACTIONS.FINALIZE_DECISION,
    WORKSPACE_ACTIONS.CREATE_CHANNEL,
    WORKSPACE_ACTIONS.CREATE_PAGE,
    WORKSPACE_ACTIONS.INVITE_GUESTS,
    WORKSPACE_ACTIONS.MANAGE_TEAMS,
    WORKSPACE_ACTIONS.USE_API,
    WORKSPACE_ACTIONS.VIEW_AUDIT_LOG,
    WORKSPACE_ACTIONS.MANAGE_INTEGRATIONS,
    WORKSPACE_ACTIONS.IMPORT_DATA,
    WORKSPACE_ACTIONS.EXPORT_WORKSPACE,
    WORKSPACE_ACTIONS.MANAGE_SECURITY,
  ],
  // Guests hold no action (H7 FR-2, FR-24); guest-aware places check grants instead.
  GUEST: [],
};

export function canPerformWorkspaceAction(role: WorkspaceRole, action: WorkspaceAction): boolean {
  return WORKSPACE_PERMISSIONS[role].includes(action);
}

export function assertCanPerformWorkspaceAction(role: WorkspaceRole, action: WorkspaceAction): void {
  if (!canPerformWorkspaceAction(role, action)) {
    throw new AppError("FORBIDDEN", "Insufficient permissions for this action.");
  }
}

export function canManageDecisions(role: WorkspaceRole): boolean {
  return canPerformWorkspaceAction(role, WORKSPACE_ACTIONS.MANAGE_DECISION);
}

// Authors may change their own proposal; managers may change any proposal.
export function assertCanEditDecision(role: WorkspaceRole, isAuthor: boolean): void {
  if (!isAuthor && !canManageDecisions(role)) {
    throw new AppError("FORBIDDEN", "Only the proposal author or a workspace manager can edit it.");
  }
}

// Authors may delete their own proposal before it is finalized; managers may
// delete any decision. Callers check replacement links separately.
export function assertCanDeleteDecision(
  role: WorkspaceRole,
  isAuthor: boolean,
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED",
): void {
  if (canManageDecisions(role)) return;
  if (!isAuthor) throw new AppError("FORBIDDEN", "Only the proposal author or a workspace manager can delete it.");
  if (status !== "PROPOSED") throw new AppError("FORBIDDEN", "Only a workspace manager can delete a finalized decision.");
}

// ---------------------------------------------------------------------------
// Signature depth (H2 FRD, Permissions)
// ---------------------------------------------------------------------------

type StewardedDecision = { createdById: string | null; ownerId: string | null };

// A decision's stewards: its creator, its owner, or a manager. They set its
// type, fields and matrix (while proposed) and its details, and link it.
export function canSteward(role: WorkspaceRole, decision: StewardedDecision, userId: string): boolean {
  return canManageDecisions(role) || decision.createdById === userId || decision.ownerId === userId;
}

export function assertCanSteward(role: WorkspaceRole, decision: StewardedDecision, userId: string): void {
  if (!canSteward(role, decision, userId)) {
    throw new AppError("FORBIDDEN", "Only the decision's creator, its owner or a workspace manager can change this.");
  }
}

// Revisits and outcome reviews: the owner or a manager (FR-24, FR-28).
export function canRecordFollowThrough(role: WorkspaceRole, decision: { ownerId: string | null }, userId: string): boolean {
  return canManageDecisions(role) || decision.ownerId === userId;
}

// Marking a comment as a question: its author or a manager (FR-4).
export function canMarkQuestion(role: WorkspaceRole, commentAuthorId: string | null, userId: string): boolean {
  return canManageDecisions(role) || commentAuthorId === userId;
}

// Answering: the asker, the discussion's author, or a manager (FR-5).
export function canAnswerQuestion(
  role: WorkspaceRole,
  question: { askerId: string | null; discussionAuthorId: string | null },
  userId: string,
): boolean {
  return canManageDecisions(role) || question.askerId === userId || question.discussionAuthorId === userId;
}

// Reopening: the asker or a manager (FR-7).
export function canReopenQuestion(role: WorkspaceRole, question: { askerId: string | null }, userId: string): boolean {
  return canManageDecisions(role) || question.askerId === userId;
}

// Dissent notes: any member records their own on a finalized or superseded
// decision; only its author edits or withdraws it, managers included (FR-11,
// FR-12). A note whose author was erased belongs to nobody.
export function canChangeDissent(dissent: { authorId: string | null }, userId: string): boolean {
  return dissent.authorId !== null && dissent.authorId === userId;
}

// Saved views are personal: only the member who saved one sees or changes it,
// managers included (FR-38).
export function canChangeSavedView(view: { userId: string }, userId: string): boolean {
  return view.userId === userId;
}

// mayInvite: the caller was already checked for INVITE_MEMBERS (H7 FR-17), which a
// policy or a grant can give to members. They bring in members only; making
// someone an admin still takes a manager.
export function assertCanAssignRoleOnAddMember(actorRole: WorkspaceRole, assignedRole: WorkspaceRole, mayInvite = false): void {
  if (!mayInvite || assignedRole === "ADMIN") assertCanPerformWorkspaceAction(actorRole, WORKSPACE_ACTIONS.ADD_MEMBER);

  if (assignedRole === "OWNER") {
    throw new AppError("BAD_REQUEST", "Use transferOwnership endpoint to assign OWNER role.");
  }
}

export function assertCanUpdateMemberRole(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
  nextRole: WorkspaceRole,
): void {
  assertCanPerformWorkspaceAction(actorRole, WORKSPACE_ACTIONS.UPDATE_MEMBER_ROLE);

  // Guests are managed on the Guests page (H7 FR-26), never through a role change.
  if (targetRole === "GUEST" || nextRole === "GUEST") {
    throw new AppError("BAD_REQUEST", "Change a guest's access on the Guests page.");
  }

  if (nextRole === "OWNER") {
    throw new AppError("BAD_REQUEST", "Use transferOwnership endpoint to assign OWNER role.");
  }

  if (targetRole === "OWNER") {
    throw new AppError("BAD_REQUEST", "Cannot update OWNER role from this endpoint.");
  }
}

export function assertCanRemoveMember(actorRole: WorkspaceRole, targetRole: WorkspaceRole): void {
  assertCanPerformWorkspaceAction(actorRole, WORKSPACE_ACTIONS.REMOVE_MEMBER);

  if (targetRole === "OWNER") {
    throw new AppError("BAD_REQUEST", "Workspace owner cannot be removed.");
  }

  if (actorRole === "ADMIN" && targetRole === "ADMIN") {
    throw new AppError("FORBIDDEN", "Admins cannot remove other admins.");
  }
}

export function assertExactlyOneOwner(roles: WorkspaceRole[]): void {
  const ownerCount = roles.filter((role) => role === "OWNER").length;
  if (ownerCount !== 1) {
    throw new AppError("INTERNAL", "Workspace owner invariant violated.");
  }
}
