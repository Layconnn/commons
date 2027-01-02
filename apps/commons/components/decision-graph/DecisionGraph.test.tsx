import { ChakraProvider } from "@chakra-ui/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render as renderPlain, screen, within } from "@testing-library/react";
import { chooseRowAction } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const render = (view: ReactElement) => renderPlain(view, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

const mocks = vi.hoisted(() => ({
  push: vi.fn(), replace: vi.fn(), unlink: vi.fn(),
  search: "",
  graph: null as unknown,
  graphInput: null as unknown,
}));

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useParams: () => ({ workspaceId: "c000000000000000000000001" }),
  usePathname: () => "/workspace/c000000000000000000000001/decisions/graph",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform", viewerRole: "OWNER" }, error: null }) }));
vi.mock("@/hooks/useDecisionLinks", () => ({
  useLinkActions: () => ({ remove: { mutate: mocks.unlink, reset: vi.fn(), isPending: false, error: null } }),
  useDecisionGraph: (input: unknown) => { mocks.graphInput = input; return { data: mocks.graph, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }; },
}));

import { DecisionGraph } from "./DecisionGraph";
import { DecisionGraphPage } from "./DecisionGraphPage";
import { wrapLabel } from "./graphText";

const ws = "c000000000000000000000001";
const nodes = [
  { id: "a", question: "Use PostgreSQL for records", status: "DECIDED" as const, type: "ADR" },
  { id: "b", question: "Add read replicas", status: "PROPOSED" as const, type: "GENERAL" },
  { id: "c", question: "Use MySQL", status: "SUPERSEDED" as const, type: "GENERAL" },
];
const edges = [
  { id: "e1", from: "b", to: "a", type: "DEPENDS_ON" as const },
  { id: "e2", from: "a", to: "c", type: "REPLACES" as const },
];

beforeEach(() => {
  mocks.push.mockReset(); mocks.replace.mockReset();
  mocks.search = "";
  mocks.graph = { nodes, edges, total: 3, truncated: false, limit: 300 };
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => cleanup());

describe("DecisionGraph (signature depth FR-31, FR-32)", () => {
  it("draws every decision as a keyboard link with its status in words, in column order", () => {
    render(<DecisionGraph workspaceId={ws} nodes={nodes} edges={edges} />);
    const links = screen.getAllByRole("link");
    // Replaced, then what replaced it, then what depends on that.
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "Use MySQL, Replaced", "Use PostgreSQL for records, Decided", "Add read replicas, Proposal",
    ]);
    for (const link of links) {
      expect(link.getAttribute("tabindex")).toBe("0");
      // The drawn words sit beside the link, so its name is only the label (WCAG 2.5.3).
      expect(link.querySelector("text")).toBeNull();
      expect(link.parentElement?.querySelector("g[aria-hidden='true'] text")).not.toBeNull();
    }
    fireEvent.keyDown(links[1]!, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${ws}/decisions/a`);
    fireEvent.click(links[2]!);
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${ws}/decisions/b`);
  });

  it("names each edge and explains shapes and line styles in a legend", () => {
    const { container } = render(<DecisionGraph workspaceId={ws} nodes={nodes} edges={edges} />);
    const titles = [...container.querySelectorAll("path > title")].map((title) => title.textContent);
    expect(titles).toEqual(["Add read replicas depends on Use PostgreSQL for records", "Use PostgreSQL for records replaces Use MySQL"]);
    const legend = screen.getByRole("list", { name: "Legend" });
    expect(within(legend).getAllByRole("listitem").map((entry) => entry.textContent)).toEqual(["Proposal", "Decided", "Replaced", "Depends on", "Replaces", "Conflicts with", "Related to"]);
  });

  it("zooms with buttons and says the zoom level", () => {
    render(<DecisionGraph workspaceId={ws} nodes={nodes} edges={edges} />);
    expect(screen.getByText("100%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("125%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("80%")).toBeTruthy();
  });

  it("wraps long questions into two lines that end in an ellipsis", () => {
    expect(wrapLabel("Short question")).toEqual(["Short question"]);
    const lines = wrapLabel("Should we move every service to one shared PostgreSQL cluster this quarter or next");
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("…")).toBe(true);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(28);
  });
});

describe("DecisionGraphPage (signature depth FR-31, FR-32, FR-34)", () => {
  it("reads filters from the address and writes changes back to it", () => {
    mocks.search = "type=ADR&bogus=1";
    render(<DecisionGraphPage />);
    expect(mocks.graphInput).toEqual({ workspaceId: ws, type: "ADR", status: undefined, all: false });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "DECIDED" } });
    expect(mocks.replace).toHaveBeenCalledWith("/workspace/c000000000000000000000001/decisions/graph?type=ADR&status=DECIDED", { scroll: false });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/c000000000000000000000001/decisions/graph", { scroll: false });
  });

  it("has a List tab with the same links as a table", () => {
    render(<DecisionGraphPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Decision graph" })).toBeTruthy();
    const listTab = screen.getByRole("tab", { name: "List" });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Graph" }), { key: "ArrowRight" });
    expect(listTab.getAttribute("aria-selected")).toBe("true");
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").slice(0, 4).map((cell) => cell.textContent));
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Add read replicas", "Use PostgreSQL for records"]);
    expect(rows).toEqual([
      ["Proposal", "depends on", "Use PostgreSQL for records", "Decided"],
      ["Decided", "replaces", "Use MySQL", "Replaced"],
    ]);
  });

  it("lets a manager remove a link, after a dialog that names both decisions", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    render(<DecisionGraphPage />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Graph" }), { key: "ArrowRight" });
    await chooseRowAction("Add read replicas depends on Use PostgreSQL for records", "Remove link");
    const dialog = screen.getByRole("dialog", { name: "Remove this link?" });
    expect(dialog.textContent).toContain("“Add read replicas” depends on “Use PostgreSQL for records”");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove link" }));
    expect(mocks.unlink).toHaveBeenCalledWith({ workspaceId: ws, linkId: edges[0]!.id }, expect.anything());
  });

  it("offers Show all past the most recently updated decisions", () => {
    mocks.graph = { nodes, edges, total: 420, truncated: true, limit: 300 };
    render(<DecisionGraphPage />);
    expect(screen.getByText("Showing the 3 most recently updated of 420 decisions.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(mocks.graphInput).toMatchObject({ all: true });
  });

  it("says so when there are no links yet", () => {
    mocks.graph = { nodes, edges: [], total: 3, truncated: false, limit: 300 };
    render(<DecisionGraphPage />);
    expect(screen.getByText("No links yet. Link a decision from its page to see how your reasoning connects.")).toBeTruthy();
  });
});
