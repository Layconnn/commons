import { describe, expect, it } from "vitest";

import { NO_ACCESS, pagePermissions, type PageAccessFacts } from "./permissions";

// The FRD Permissions table (knowledge FRD, FR-5 to FR-8, FR-25, FR-59).

const base: PageAccessFacts = { access: "WORKSPACE", createdById: "creator", ownerId: "owner", isTemplate: false, archived: false, role: "MEMBER", isEditor: false };
const can = (facts: Partial<PageAccessFacts>, userId: string) => pagePermissions({ ...base, ...facts }, userId);

describe("page permissions", () => {
  it("lets every member read and edit a Workspace page, and trash it", () => {
    expect(can({}, "member")).toEqual({ canRead: true, canComment: true, canEdit: true, canManage: false, canTrash: true, canVerify: false });
  });

  it("lets every member read and comment on a Locked page; owner, editors and managers edit", () => {
    expect(can({ access: "LOCKED" }, "member")).toMatchObject({ canRead: true, canComment: true, canEdit: false, canTrash: false });
    expect(can({ access: "LOCKED", isEditor: true }, "member")).toMatchObject({ canEdit: true, canManage: false });
    expect(can({ access: "LOCKED" }, "owner")).toMatchObject({ canEdit: true, canManage: true, canVerify: true });
    expect(can({ access: "LOCKED", role: "ADMIN" }, "admin")).toMatchObject({ canEdit: true, canManage: true, canVerify: true });
    expect(can({ access: "LOCKED" }, "creator")).toMatchObject({ canEdit: false, canTrash: true });
  });

  it("hides a private page from everyone but its creator, managers included", () => {
    expect(can({ access: "PRIVATE" }, "member")).toEqual(NO_ACCESS);
    expect(can({ access: "PRIVATE", role: "OWNER" }, "boss")).toEqual(NO_ACCESS);
    expect(can({ access: "PRIVATE" }, "creator")).toMatchObject({ canRead: true, canEdit: true, canManage: true, canVerify: false });
  });

  it("lets template creators and managers edit a template, members only use it", () => {
    expect(can({ isTemplate: true }, "member")).toMatchObject({ canRead: true, canEdit: false, canManage: false });
    expect(can({ isTemplate: true }, "creator")).toMatchObject({ canEdit: true, canManage: true });
    expect(can({ isTemplate: true, role: "ADMIN" }, "admin")).toMatchObject({ canEdit: true });
  });

  it("makes trashed pages read-only and refuses people outside the workspace", () => {
    expect(can({ archived: true }, "member")).toMatchObject({ canRead: true, canEdit: false });
    expect(can({ role: null }, "member")).toEqual(NO_ACCESS);
  });
});
