import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectDetail, ProjectListItem } from "@repo/validators/project";
import { buildCommands } from "@/components/command/commandItems";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const P = "c000000000000000000000055";
const mocks = vi.hoisted(() => ({
  params: "",
  list: [] as unknown[],
  listInputs: [] as unknown[],
  complete: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  detail: null as unknown,
  create: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.params),
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/lib/trpc/api-client", () => {
  const invalidate = { invalidate: vi.fn() };
  return {
    trpc: {
      useUtils: () => ({ project: { list: invalidate, get: invalidate }, task: { board: invalidate, get: invalidate } }),
      project: {
        list: { useQuery: (input: unknown) => { mocks.listInputs.push(input); return { data: mocks.list, isLoading: false, error: null, isFetching: false, refetch: vi.fn() }; } },
        complete: { useMutation: () => ({ mutate: mocks.complete, isPending: false }) },
        create: { useMutation: () => ({ mutateAsync: mocks.create, isPending: false }) },
        update: { useMutation: () => ({ mutate: mocks.update, mutateAsync: vi.fn(), isPending: false, error: null }) },
        get: { useQuery: () => ({ data: mocks.detail, error: null, isFetching: false, refetch: vi.fn() }) },
        delete: { useMutation: () => ({ mutate: mocks.remove, isPending: false, error: null }) },
        setDecisions: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) },
      },
      workspace: {
        listMembers: { useQuery: () => ({ data: { items: [{ userId: "c000000000000000000000009", user: { name: "Ada Lovelace", username: "ada" } }] } }) },
        getById: { useQuery: () => ({ data: { name: "Acme" } }) },
      },
      decision: {
        listByWorkspace: { useQuery: () => ({ isLoading: false, data: { items: [{ id: "c000000000000000000000077", question: "Use PostgreSQL for search?", status: "DECIDED" }] } }) },
      },
    },
  };
});

import { CompleteProjectDialog, openTaskCount } from "./CompleteProjectDialog";
import { ProjectsPage } from "./ProjectsPage";
import { isLate, progressLabel, progressPercent } from "./projectUI";

function project(overrides: Partial<ProjectListItem> = {}): ProjectListItem {
  return {
    id: P, name: "Search revamp", icon: "🔎", status: "ACTIVE",
    lead: { id: "c000000000000000000000009", label: "Ada Lovelace", avatarKey: null, member: true },
    targetDate: new Date("2099-03-31T00:00:00Z"), progress: { done: 3, total: 8 }, overdue: 2,
    decisions: [{ id: "c000000000000000000000077", number: 7, question: "Use PostgreSQL for search?" }],
    updatedAt: new Date(), ...overrides,
  };
}

function detail(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    ...project(), description: "", startedAt: null, completedAt: null, createdBy: { id: null, label: "Ada" },
    byStatus: { BACKLOG: 1, TODO: 2, IN_PROGRESS: 1, IN_REVIEW: 0, DONE: 3, CANCELED: 1 },
    decisionChips: [], viewer: { canEdit: true, canDelete: true }, ...overrides,
  };
}

const wrap = (node: React.ReactNode) => render(<ChakraProvider value={uiSystem}>{node}</ChakraProvider>);

describe("project helpers (FR-30)", () => {
  it("counts progress as Done over not Canceled, and lateness only while unfinished", () => {
    expect(progressLabel({ done: 12, total: 20 })).toBe("12 of 20 tasks");
    expect(progressLabel({ done: 0, total: 0 })).toBe("No tasks yet");
    expect(progressPercent({ done: 1, total: 3 })).toBe(33);
    expect(isLate({ status: "ACTIVE", targetDate: new Date("2020-01-01") })).toBe(true);
    expect(isLate({ status: "COMPLETED", targetDate: new Date("2020-01-01") })).toBe(false);
    expect(openTaskCount(detail())).toBe(4);
  });
});

describe("ProjectsPage (F8.1, FR-29, FR-30)", () => {
  beforeEach(() => { mocks.params = ""; mocks.list = [project()]; mocks.listInputs = []; mocks.create.mockReset(); mocks.detail = detail();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(cleanup);

  it("lists projects, filters by status and lead, and starts on open projects", () => {
    wrap(<ProjectsPage workspaceId={W} />);
    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Projects" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("link", { name: "Search revamp" }).getAttribute("href")).toBe(`/workspace/${W}/projects/${P}`);
    for (const words of ["Active", "3 of 8 tasks", "2 overdue,", "Mar 31, 2099", "Ada Lovelace", "D7 · Use PostgreSQL for search?"]) expect(within(table).getByText(words)).toBeTruthy();
    expect(mocks.listInputs).toContainEqual({ workspaceId: W, statuses: ["PLANNED", "ACTIVE", "PAUSED"] });
    fireEvent.click(screen.getByRole("button", { name: "Completed" }));
    expect(mocks.listInputs).toContainEqual({ workspaceId: W, statuses: ["COMPLETED"] });
    fireEvent.change(screen.getByRole("combobox", { name: "Lead" }), { target: { value: "none" } });
    expect(mocks.listInputs).toContainEqual({ workspaceId: W, statuses: ["COMPLETED"], leadId: "none" });
  });

  it("has every action in a project's menu, each with its dialog", async () => {
    wrap(<ProjectsPage workspaceId={W} />);
    expect(within(await openRowMenu("Search revamp")).getAllByRole("menuitem").map((entry) => entry.textContent?.trim())).toEqual(["Open", "View details", "Edit", "Change status", "Change lead", "Change target date", "Complete", "Copy link", "Delete"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Change status" }));
    const status = await screen.findByRole("dialog", { name: "Change status" });
    fireEvent.change(within(status).getByRole("combobox", { name: "Status" }), { target: { value: "PAUSED" } });
    fireEvent.click(within(status).getByRole("button", { name: "Save" }));
    expect(mocks.update.mock.calls[0]![0]).toEqual({ workspaceId: W, projectId: P, status: "PAUSED" });
    fireEvent.click(within(status).getByRole("button", { name: "Cancel" }));
    await chooseRowAction("Search revamp", "Delete");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete project" })).getByRole("button", { name: "Delete project" }));
    expect(mocks.remove.mock.calls[0]![0]).toEqual({ workspaceId: W, projectId: P });
  });

  it("says what projects are for when there are none", () => {
    mocks.list = [];
    wrap(<ProjectsPage workspaceId={W} />);
    expect(screen.getByText("No projects yet. A project groups tasks toward one or more decisions.")).toBeTruthy();
  });

  it("creates a project from the form with its decisions, then opens it", async () => {
    mocks.create.mockResolvedValue({ id: P });
    wrap(<ProjectsPage workspaceId={W} />);
    fireEvent.click(screen.getAllByRole("button", { name: "New project" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "New project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Name the project.");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Search revamp" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Use PostgreSQL for search?" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/projects/${P}`));
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: W, name: "Search revamp", status: "PLANNED", decisionIds: ["c000000000000000000000077"], leadId: null, targetDate: null }));
  });

  it("opens the form for Cmd-K's New project (?new=1)", () => {
    mocks.params = "new=1";
    wrap(<ProjectsPage workspaceId={W} />);
    expect(screen.getByRole("dialog", { name: "New project" })).toBeTruthy();
  });
});

describe("CompleteProjectDialog (F8.3, FR-32)", () => {
  beforeEach(() => { mocks.complete.mockReset(); mocks.list = [project(), project({ id: "c000000000000000000000056", name: "Billing" })]; });
  afterEach(cleanup);

  it("asks what to do with open tasks and sends the choice", () => {
    wrap(<CompleteProjectDialog workspaceId={W} project={detail()} onClose={vi.fn()} />);
    expect(screen.getByText("4 tasks are still open. Cancel them, leave them open, or move them to another project?")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Move to another project/ }));
    fireEvent.click(screen.getByRole("button", { name: "Complete project" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose the project to move them to.");
    fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "c000000000000000000000056" } });
    fireEvent.click(screen.getByRole("button", { name: "Complete project" }));
    expect(mocks.complete).toHaveBeenCalledWith({ workspaceId: W, projectId: P, openTasks: { action: "move", projectId: "c000000000000000000000056" } });
  });

  it("just confirms when nothing is open", () => {
    wrap(<CompleteProjectDialog workspaceId={W} project={detail({ byStatus: { BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 3, CANCELED: 0 } })} onClose={vi.fn()} />);
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Complete project" }));
    expect(mocks.complete).toHaveBeenCalledWith({ workspaceId: W, projectId: P, openTasks: { action: "leave" } });
  });
});

describe("Cmd-K project items", () => {
  it("offers New project and Open projects in a workspace", () => {
    const items = buildCommands({ workspace: { id: W, name: "Acme" }, workspaces: [] });
    expect(items.find((item) => item.id === "new-project")?.href).toBe(`/workspace/${W}/projects?new=1`);
    expect(items.find((item) => item.id === "open-projects")?.href).toBe(`/workspace/${W}/projects`);
    expect(buildCommands({ workspaces: [] }).some((item) => item.id === "new-project")).toBe(false);
  });
});
