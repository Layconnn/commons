import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  data: null as unknown,
  candidates: [] as unknown[],
  add: vi.fn(), remove: vi.fn(),
  addError: null as unknown,
}));

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/hooks/useDebounced", () => ({ useDebounced: <T,>(value: T) => value }));
vi.mock("@/hooks/useDecisionLinks", () => ({
  useDecisionLinks: () => ({ data: mocks.data, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useLinkCandidates: () => ({ data: { items: mocks.candidates }, error: null, isLoading: false }),
  useLinkActions: () => ({
    add: { mutate: mocks.add, isPending: false, error: mocks.addError, reset: vi.fn() },
    remove: { mutate: mocks.remove, isPending: false, error: null, reset: vi.fn() },
  }),
}));

import { DecisionLinks, groupLinks, linkInput, type LinkItem } from "./DecisionLinks";

const ws = "c000000000000000000000001", here = "c000000000000000000000002";
const item = (overrides: Partial<LinkItem>): LinkItem => ({
  id: "l1", kind: "DEPENDS_ON", label: "Depends on", linkId: "l1", canRemove: false,
  decision: { id: "c000000000000000000000003", question: "Use PostgreSQL", status: "DECIDED" }, ...overrides,
});

describe("DecisionLinks (signature depth FR-29, FR-30)", () => {
  beforeEach(() => {
    mocks.data = { items: [], viewer: { canLink: false } };
    mocks.candidates = []; mocks.addError = null;
    mocks.add.mockReset(); mocks.remove.mockReset();
  });
  afterEach(() => cleanup());

  it("groups links by their wording for this side, needs first and supersession last", () => {
    const groups = groupLinks([
      item({ id: "a", label: "Related to", kind: "RELATES_TO" }),
      item({ id: "b", label: "Replaced by", kind: "REPLACED_BY", linkId: null }),
      item({ id: "c", label: "Needed by" }),
      item({ id: "d", label: "Depends on" }),
    ]);
    expect(groups.map(([label]) => label)).toEqual(["Depends on", "Needed by", "Related to", "Replaced by"]);
  });

  it("stores Needed by as the other decision depending on this one", () => {
    expect(linkInput(ws, here, "other", "NEEDED_BY")).toEqual({ workspaceId: ws, fromId: "other", toId: here, type: "DEPENDS_ON" });
    expect(linkInput(ws, here, "other", "CONFLICTS_WITH")).toEqual({ workspaceId: ws, fromId: here, toId: "other", type: "CONFLICTS_WITH" });
  });

  it("shows each link with its decision and status, and no controls for members who can't change them", () => {
    mocks.data = { items: [item({}), item({ id: "r", kind: "REPLACES", label: "Replaces", linkId: null, decision: { id: "c000000000000000000000004", question: "Use MySQL", status: "SUPERSEDED" } })], viewer: { canLink: false } };
    render(<DecisionLinks workspaceId={ws} decisionId={here} />);
    expect(screen.getByRole("heading", { name: "Related decisions · 2" })).toBeTruthy();
    const depends = screen.getByRole("list", { name: "Depends on" });
    expect(within(depends).getByRole("link", { name: "Use PostgreSQL" }).getAttribute("href")).toBe(`/workspace/${ws}/decisions/c000000000000000000000003`);
    expect(within(depends).getByText("Decided")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Replaces" })).getByText("Replaced")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link a decision" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove link/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Open the graph/ }).getAttribute("href")).toBe(`/workspace/${ws}/decisions/graph`);
  });

  it("lets a steward remove a stored link but never a supersession", () => {
    mocks.data = { items: [item({ canRemove: true }), item({ id: "r", kind: "REPLACES", label: "Replaces", linkId: null, canRemove: false })], viewer: { canLink: true } };
    render(<DecisionLinks workspaceId={ws} decisionId={here} />);
    const buttons = screen.getAllByRole("button", { name: /Remove link/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: ws, linkId: "l1" });
  });

  it("links a chosen decision with the chosen relation, and marks ones already linked that way", () => {
    mocks.data = { items: [], viewer: { canLink: true } };
    mocks.candidates = [
      { id: "c000000000000000000000005", question: "Adopt a queue", status: "PROPOSED", type: "GENERAL", linked: ["RELATES_TO"] },
      { id: "c000000000000000000000006", question: "Pick a region", status: "DECIDED", type: "GENERAL", linked: [] },
    ];
    render(<DecisionLinks workspaceId={ws} decisionId={here} />);
    fireEvent.click(screen.getByRole("button", { name: "Link a decision" }));
    const dialog = screen.getByRole("dialog", { name: "Link a decision" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Link decision" }));
    expect(within(dialog).getByText("Choose a decision to link.")).toBeTruthy();
    expect(mocks.add).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("radio", { name: "Related to" }));
    expect((within(dialog).getByRole("radio", { name: /Adopt a queue/ }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Needed by" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Pick a region/ }));
    expect(within(dialog).getByText(/This decision is needed by/).textContent).toContain("“Pick a region”");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link decision" }));
    expect(mocks.add).toHaveBeenCalledWith({ workspaceId: ws, fromId: "c000000000000000000000006", toId: here, type: "DEPENDS_ON" }, expect.anything());
  });

  it("shows the server's reason when a link is refused", () => {
    mocks.data = { items: [], viewer: { canLink: true } };
    mocks.addError = { data: { code: "CONFLICT" }, message: "That would make a loop: “Pick a region” already depends on this decision." };
    render(<DecisionLinks workspaceId={ws} decisionId={here} />);
    fireEvent.click(screen.getByRole("button", { name: "Link a decision" }));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("That would make a loop");
  });
});
