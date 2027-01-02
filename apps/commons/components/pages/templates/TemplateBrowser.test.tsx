import { ChakraProvider } from "@chakra-ui/react";
import { act, cleanup, fireEvent, render as renderPlain, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TemplateItem } from "@repo/validators/page-template";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { builtInTemplate, BUILT_IN_TEMPLATE_LIST, fillContent } from "@/lib/pages/templates";
import { uiSystem } from "@/lib/ui-system";

const render = (view: ReactElement) => renderPlain(view, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

const W = "cw00000000000000000000001";
const T = "ct00000000000000000000001";
type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: null | { message: string; data?: { code?: string } } };
const mutation = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  list: { data: undefined as unknown, error: null as unknown, isFetching: false, refetch: () => undefined },
  actions: {} as Record<string, unknown>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, onClick, className }: { href: string; children: ReactNode; onClick?: () => void; className?: string }) => <a href={href} onClick={onClick} className={className}>{children}</a>,
}));
vi.mock("./useTemplates", async (original) => ({
  ...(await original<typeof import("./useTemplates")>()),
  useTemplateList: () => mocks.list,
  useTemplatePreview: (_workspaceId: string, key: string | null) => {
    const builtIn = key ? builtInTemplate(key) : null;
    const content = builtIn
      ? fillContent(builtIn.content(), { date: "31 Dec 2026", me: "Ada", userId: "cu" })
      : { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Our incident review" }] }] };
    return { data: { key, name: builtIn?.name ?? "Incident review", icon: null, content }, error: null };
  },
  useTemplateActions: () => mocks.actions,
}));

import { TemplateBrowser } from "./TemplateBrowser";

const builtIns: TemplateItem[] = BUILT_IN_TEMPLATE_LIST.map((template) => ({
  key: template.key, builtIn: true, name: template.name, description: template.description, icon: template.icon, createdBy: null, updatedAt: null, can: { edit: false, delete: false },
}));
const incident: TemplateItem = {
  key: T, builtIn: false, name: "Incident review", description: "After an outage", icon: "🚨", createdBy: { id: "cu", label: "Ada" }, updatedAt: new Date(), can: { edit: true, delete: true },
};

let actions: Record<"createPage" | "update" | "remove" | "save", Mutation>;

describe("TemplateBrowser (FR-23 to FR-25)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.push.mockReset();
    mocks.list.data = [...builtIns, incident];
    mocks.list.error = null;
    actions = { createPage: mutation(), update: mutation(), remove: mutation(), save: mutation() };
    mocks.actions = actions;
  });
  afterEach(() => cleanup());
  const choose = (name: string, label = "Use template") => fireEvent.click(screen.getByRole("button", { name: `${label}: ${name}` }));
  const confirm = (label: string) => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: label }));

  it("lists built-ins first, then workspace templates, and shows what is in the chosen one", () => {
    render(<TemplateBrowser workspaceId={W} headingLevel={2} />);
    expect(screen.getByRole("heading", { name: "Built in", level: 2 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "This workspace", level: 2 })).toBeTruthy();
    const names = screen.getAllByRole("rowheader").map((cell) => cell.textContent?.replace(/^\P{L}+/u, ""));
    expect(names).toEqual(["Proposal", "Meeting notes", "Project spec", "Retrospective", "One-on-one", "Weekly update", "Incident review"]);
    choose("Proposal");
    const preview = screen.getByRole("region", { name: "Preview of Proposal" });
    expect(within(preview).getByRole("heading", { name: "Decisions this proposal asks for" })).toBeTruthy();
    expect(within(preview).getByText("Decision to record")).toBeTruthy();
    expect(within(preview).getAllByText("@Ada").length).toBeGreaterThan(0);
    confirm("Cancel");
    choose("Meeting notes");
    expect(screen.getByRole("region", { name: "Preview of Meeting notes" })).toBeTruthy();
    expect(screen.getByText("To-do:")).toBeTruthy();
  });

  it("creates a page from the chosen template and opens it", () => {
    const onDone = vi.fn();
    render(<TemplateBrowser workspaceId={W} parentId="cp00000000000000000000009" onDone={onDone} />);
    choose("Retrospective");
    confirm("Use template");
    expect(actions.createPage.mutate).toHaveBeenCalledWith({ workspaceId: W, key: "retrospective", parentId: "cp00000000000000000000009", private: false }, expect.anything());
    act(() => { actions.createPage.mutate.mock.calls[0]![1].onSuccess({ id: "cp00000000000000000000002" }); });
    expect(onDone).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/pages/cp00000000000000000000002`);
  });

  it("fills an empty page instead when given one, and stays on it", () => {
    const onDone = vi.fn();
    render(<TemplateBrowser workspaceId={W} pageId="cp00000000000000000000003" onDone={onDone} />);
    choose("Proposal", "Use on this page");
    confirm("Use on this page");
    expect(actions.createPage.mutate.mock.calls[0]![0]).toEqual({ workspaceId: W, key: "proposal", parentId: null, private: false, pageId: "cp00000000000000000000003" });
    act(() => { actions.createPage.mutate.mock.calls[0]![1].onSuccess({ id: "cp00000000000000000000003" }); });
    expect(onDone).toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("lets a template's steward rename, edit and delete it; built-ins have no such actions", async () => {
    render(<TemplateBrowser workspaceId={W} />);
    expect(within(await openRowMenu("Proposal")).getAllByRole("menuitem")).toHaveLength(1);
    cleanup();
    render(<TemplateBrowser workspaceId={W} />);
    await chooseRowAction("Incident review", "Edit content");
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/pages/${T}`);
    await chooseRowAction("Incident review", "Rename");
    const dialog = screen.getByRole("dialog", { name: "Rename template" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "  Postmortem " } });
    confirm("Save");
    expect(actions.update.mutate).toHaveBeenCalledWith({ templateId: T, name: "Postmortem", description: "After an outage" }, expect.anything());
    act(() => { actions.update.mutate.mock.calls[0]![1].onSuccess(); });
    await chooseRowAction("Incident review", "Delete");
    expect(screen.getByText(/Pages made from it keep their content/)).toBeTruthy();
    confirm("Delete template");
    expect(actions.remove.mutate).toHaveBeenCalledWith({ templateId: T }, expect.anything());
  });

  it("refuses an empty name and explains an empty workspace list", async () => {
    mocks.list.data = builtIns;
    render(<TemplateBrowser workspaceId={W} />);
    expect(screen.getByText(/No workspace templates yet/)).toBeTruthy();
    cleanup();
    mocks.list.data = [...builtIns, incident];
    render(<TemplateBrowser workspaceId={W} />);
    await chooseRowAction("Incident review", "Rename");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: " " } });
    confirm("Save");
    expect(actions.update.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Name the template.");
  });

  it("closes what is open about a template deleted elsewhere", () => {
    const { rerender } = render(<TemplateBrowser workspaceId={W} initialKey={T} />);
    expect(screen.getByRole("region", { name: "Preview of Incident review" })).toBeTruthy();
    mocks.list.data = builtIns;
    rerender(<TemplateBrowser workspaceId={W} initialKey={T} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the server's words when a page can't be created", () => {
    actions.createPage.error = { message: "This workspace has 5,000 pages, the most it can hold.", data: { code: "CONFLICT" } };
    render(<TemplateBrowser workspaceId={W} />);
    choose("Proposal");
    expect(screen.getByRole("alert").textContent).toBe("This workspace has 5,000 pages, the most it can hold.");
  });
});
