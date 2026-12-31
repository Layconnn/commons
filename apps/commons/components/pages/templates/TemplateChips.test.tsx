import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageMeta } from "@repo/validators/page";

const W = "cw00000000000000000000001";
const P = "cp00000000000000000000001";
const mocks = vi.hoisted(() => ({
  createPage: { mutate: vi.fn(), isPending: false, error: null as null | { message: string; data?: { code?: string } } },
  gallery: vi.fn(),
}));
vi.mock("./useTemplates", async (original) => ({
  ...(await original<typeof import("./useTemplates")>()),
  useTemplateActions: () => ({ createPage: mocks.createPage }),
}));
vi.mock("./TemplateGallery", () => ({
  TemplateGallery: (props: { open: boolean; pageId?: string }) => { mocks.gallery(props); return props.open ? <div role="dialog" aria-label="Gallery">{props.pageId}</div> : null; },
}));

import { showsTemplateChips, TemplateChips } from "./TemplateChips";

const viewer = { canRead: true, canComment: true, canEdit: true, canManage: true, canTrash: true, canVerify: true };
function page(extra: Partial<PageMeta> = {}): PageMeta {
  return {
    id: P, workspaceId: W, kind: "DOC", title: "", icon: null, access: "WORKSPACE", parentId: null, databaseId: null, isTemplate: false, fromTemplate: null,
    createdBy: { id: "cu", label: "Ada" }, owner: { id: "cu", label: "Ada" }, editors: [], createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null,
    archivedAt: null, wordCount: 0, breadcrumbs: [], viewer, verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...extra,
  };
}

describe("TemplateChips (FR-26)", () => {
  beforeEach(() => { mocks.createPage.mutate.mockReset(); mocks.createPage.error = null; mocks.createPage.isPending = false; });
  afterEach(() => cleanup());

  it("offers three templates and More templates… on an empty page, and a chip fills this page", () => {
    render(<TemplateChips page={page()} />);
    const group = screen.getByRole("group", { name: "Start from a template" });
    const names = Array.from(group.querySelectorAll("button")).map((button) => button.textContent);
    expect(names).toEqual(["📝Proposal", "🗓️Meeting notes", "📐Project spec", "More templates…"]);
    fireEvent.click(screen.getByRole("button", { name: /Meeting notes/ }));
    expect(mocks.createPage.mutate).toHaveBeenCalledWith({ workspaceId: W, key: "meeting-notes", pageId: P });
  });

  it("opens the gallery for this page from More templates…", () => {
    render(<TemplateChips page={page()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More templates…" }));
    expect(screen.getByRole("dialog", { name: "Gallery" }).textContent).toBe(P);
  });

  it("leaves once the page has a title or content, came from a template, or can't be edited here", () => {
    expect(showsTemplateChips(page())).toBe(true);
    expect(showsTemplateChips(page({ title: "Plan" }))).toBe(false);
    expect(showsTemplateChips(page({ wordCount: 3 }))).toBe(false);
    expect(showsTemplateChips(page({ fromTemplate: "proposal" }))).toBe(false);
    expect(showsTemplateChips(page({ viewer: { ...viewer, canEdit: false } }))).toBe(false);
    expect(showsTemplateChips(page({ isTemplate: true }))).toBe(false);
    expect(showsTemplateChips(page({ kind: "DATABASE" }))).toBe(false);
    expect(showsTemplateChips(page({ databaseId: "cd00000000000000000000001" }))).toBe(false);
    expect(showsTemplateChips(page({ archivedAt: new Date() }))).toBe(false);
    const { container } = render(<TemplateChips page={page({ wordCount: 12 })} />);
    expect(container.textContent).toBe("");
  });

  it("says when the page got content first", () => {
    mocks.createPage.error = { message: "This page already has content. Start a new page from the template instead.", data: { code: "CONFLICT" } };
    render(<TemplateChips page={page()} />);
    expect(screen.getByRole("alert").textContent).toBe("This page already has content. Start a new page from the template instead.");
  });
});
