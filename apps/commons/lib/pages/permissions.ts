import type { PageAccessLevel, PageViewer } from "@repo/validators/page";

// Who may do what with a page (knowledge FRD, Permissions; FR-5 to FR-8,
// FR-25, FR-59). Pure, so the server (server/pages/page.access.ts) and tests
// share one table. Managers are workspace OWNERs and ADMINs; they have no
// read bypass for someone else's private page (PRD decision).

export type WorkspaceRoleValue = "OWNER" | "ADMIN" | "MEMBER";

export type PageAccessFacts = {
  access: PageAccessLevel;
  createdById: string | null;
  ownerId: string | null;
  isTemplate: boolean;
  archived: boolean;
  // The viewer's role in the page's workspace; null when not a member.
  role: WorkspaceRoleValue | null;
  // The viewer is one of the page editors (Locked pages, FR-6).
  isEditor: boolean;
};

export const isManagerRole = (role: WorkspaceRoleValue | null) => role === "OWNER" || role === "ADMIN";

export const NO_ACCESS: PageViewer = { canRead: false, canComment: false, canEdit: false, canManage: false, canTrash: false, canVerify: false };

export function pagePermissions(facts: PageAccessFacts, userId: string): PageViewer {
  if (!facts.role) return NO_ACCESS;
  const creator = facts.createdById === userId;
  const owner = facts.ownerId === userId;
  const manager = isManagerRole(facts.role);

  if (facts.access === "PRIVATE") {
    if (!creator) return NO_ACCESS;
    return { canRead: true, canComment: true, canEdit: !facts.archived, canManage: true, canTrash: true, canVerify: false };
  }

  // A workspace template (FR-25): every member reads and uses it; its
  // creator and managers edit, rename and delete it.
  if (facts.isTemplate) {
    const steward = creator || manager;
    return { canRead: true, canComment: true, canEdit: steward && !facts.archived, canManage: steward, canTrash: steward, canVerify: false };
  }

  const editor = facts.access === "WORKSPACE" || owner || manager || facts.isEditor;
  return {
    canRead: true,
    canComment: true,
    canEdit: editor && !facts.archived,
    canManage: owner || manager,
    // Owner, creator or manager; any editor of a Workspace page (FR-8).
    canTrash: owner || creator || manager || facts.access === "WORKSPACE",
    canVerify: owner || manager,
  };
}
