import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const W = "cw00000000000000000000001";
const P = "cp00000000000000000000001";
const mocks = vi.hoisted(() => ({
  save: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { message: string; data?: { code?: string } } },
}));
vi.mock("./useTemplates", async (original) => ({
  ...(await original<typeof import("./useTemplates")>()),
  useTemplateActions: () => ({ save: mocks.save }),
}));
vi.mock("./TemplateGallery", () => ({
  TemplateGallery: ({ open, parentId }: { open: boolean; parentId?: string | null }) => (open ? <div role="dialog" aria-label="Gallery">{parentId}</div> : null),
}));

import { FromTemplateMenuItem, SaveAsTemplateMenuItem, SaveTemplateDialog } from "./SaveTemplateDialog";
import { templateError } from "./useTemplates";

describe("SaveTemplateDialog (FR-25)", () => {
  beforeEach(() => { mocks.save.mutate.mockReset(); mocks.save.error = null; });
  afterEach(() => cleanup());

  it("names the template after the page and saves a copy with a description", () => {
    const onSaved = vi.fn();
    render(<SaveTemplateDialog page={{ id: P, workspaceId: W, title: "Launch runbook", access: "WORKSPACE" }} onClose={vi.fn()} onSaved={onSaved} />);
    const name = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    expect(name.value).toBe("Launch runbook");
    expect(document.activeElement).toBe(name);
    expect(screen.queryByText(/This page is private/)).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: /Description/ }), { target: { value: "  For every launch " } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    expect(mocks.save.mutate).toHaveBeenCalledWith({ pageId: P, name: "Launch runbook", description: "For every launch" }, expect.anything());
    act(() => { mocks.save.mutate.mock.calls[0]![1].onSuccess({ id: "ct00000000000000000000001" }); });
    expect(onSaved).toHaveBeenCalledWith("ct00000000000000000000001");
    expect(screen.getByRole("dialog", { name: "Template saved" })).toBeTruthy();
  });

  it("needs a name, warns that a private page's content becomes visible, and shows the limit", () => {
    const { rerender } = render(<SaveTemplateDialog page={{ id: P, workspaceId: W, title: "", access: "PRIVATE" }} onClose={vi.fn()} />);
    expect(screen.getByText(/This page is private/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    expect(mocks.save.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Name the template.");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Mine" } });
    mocks.save.error = { message: "This workspace has 100 templates. Delete one to add another.", data: { code: "CONFLICT" } };
    rerender(<SaveTemplateDialog page={{ id: P, workspaceId: W, title: "", access: "PRIVATE" }} onClose={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("This workspace has 100 templates. Delete one to add another.");
  });

  it("opens from the page menu and the new page menu", () => {
    render(<div role="menu">
      <SaveAsTemplateMenuItem page={{ id: P, workspaceId: W, title: "Plan", access: "WORKSPACE" }} />
      <FromTemplateMenuItem workspaceId={W} parentId="cp00000000000000000000009" />
    </div>);
    fireEvent.click(screen.getByRole("menuitem", { name: "Save as template" }));
    expect(screen.getByRole("dialog", { name: "Save as template" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "From template…" }));
    expect(screen.getByRole("dialog", { name: "Gallery" }).textContent).toBe("cp00000000000000000000009");
  });

  it("uses the server's sentence for refusals and a fallback otherwise", () => {
    expect(templateError(null, "x")).toBeNull();
    expect(templateError({ message: "Template not found.", data: { code: "NOT_FOUND" } }, "x")).toBe("Template not found.");
    expect(templateError({ message: "[{\"code\":\"too_small\"}]", data: { code: "BAD_REQUEST" } }, "Fallback")).toBe("Fallback");
    expect(templateError({ message: "boom", data: { code: "INTERNAL_SERVER_ERROR" } }, "Fallback")).toBe("Fallback");
    expect(templateError({ message: "slow", data: { code: "TOO_MANY_REQUESTS" } }, "Fallback")).toBe("Too many changes. Wait a minute and try again.");
    expect(templateError({ message: "x", data: { code: "SERVICE_UNAVAILABLE" } }, "Fallback")).toBe("Templates aren't available here yet.");
  });
});
