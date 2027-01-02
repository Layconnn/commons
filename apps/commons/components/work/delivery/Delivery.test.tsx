import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChakraProvider, Menu } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { uiSystem } from "@/lib/ui-system";

import type { DeliveryView, TaskListItem, TaskStatusValue } from "@repo/validators/task";

// Decision delivery on the record (work FRD, F5, F6; FR-18 to FR-25): the
// chip, the Delivery section, the follow-ups dialog, the suggestion banner
// and moving a replaced decision's tasks.

const mocks = vi.hoisted(() => ({
  view: null as unknown,
  viewError: null as unknown,
  candidates: [] as { line: string; normalized: string }[],
  chips: [] as unknown[],
  create: vi.fn(),
  dismiss: vi.fn(),
  move: vi.fn(),
  taskForm: vi.fn(),
  decision: { ownerId: "cowner0000000000000000001", status: "DECIDED" } as Record<string, unknown>,
}));

const mutation = (fn: ReturnType<typeof vi.fn>) => ({ mutate: fn, reset: vi.fn(), isPending: false, error: null });

vi.mock("./useDelivery", () => ({
  useDeliveryView: () => ({ data: mocks.view, error: mocks.viewError, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useFollowUpCandidates: () => ({ data: mocks.candidates, error: null, isLoading: false }),
  useDeliveryActions: () => ({ createFromFollowUps: mutation(mocks.create), dismissSuggestion: mutation(mocks.dismiss), moveToReplacement: mutation(mocks.move), convertActionItems: mutation(vi.fn()) }),
  deliveryError: (error: unknown, fallback: string) => (error ? fallback : null),
}));
vi.mock("@/hooks/useDecision", () => ({ useDecisionDetail: () => ({ data: mocks.decision }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    workspace: { listMembers: { useQuery: () => ({ data: { items: [{ user: { id: "cowner0000000000000000001", name: "Ada Lovelace", username: "ada" } }, { user: { id: "csam00000000000000000001", name: null, username: "sam" } }] } }) } },
    project: { list: { useQuery: () => ({ data: undefined, error: { data: { code: "SERVICE_UNAVAILABLE" } } }) } },
    cycle: { list: { useQuery: () => ({ data: undefined, error: { data: { code: "SERVICE_UNAVAILABLE" } } }) } },
    delivery: { chips: { useQuery: () => ({ data: mocks.chips }) } },
  },
}));
vi.mock("@/components/work/tasks/TaskForm", () => ({ TaskForm: (props: { open: boolean; defaults?: unknown }) => { if (!props.open) return null; mocks.taskForm(props.defaults); return <div role="dialog" aria-label="New task" />; } }));
vi.mock("@/components/work/github/GitHubLinks", () => ({ GitHubLinks: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { DeliveryChip, DeliveryChipView } from "./DeliveryChip";
import { DeliveryPanel, progressText } from "./DeliveryPanel";
import { FollowUpBanner } from "./FollowUpBanner";
import { FollowUpsAction, FollowUpsDialog } from "./FollowUpsDialog";

const W = "cworkspace00000000000001";
const D = "cdecision000000000000001";
const byStatus = (counts: Partial<Record<TaskStatusValue, number>>) => ({ BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0, CANCELED: 0, ...counts });

const task = (number: number, status: TaskStatusValue, extra: Partial<TaskListItem> = {}): TaskListItem => ({
  id: `ctask${number}`, workspaceId: W, key: `COM-${number}`, number, title: `Task ${number}`, status, priority: "NONE", estimate: null, position: String(number),
  assignee: null, dueOn: null, decision: null, project: null, cycle: null, pullRequest: null, createdAt: new Date(), updatedAt: new Date(), ...extra,
});

function view(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    decision: { id: D, number: 7, question: "Use Postgres?", status: "DECIDED", deliveredAt: null, replacement: null },
    summary: { total: 0, done: 0, canceled: 0, byStatus: byStatus({}), delivered: false, deliveredAt: null },
    tasks: [], projects: [], links: [], openOnReplaced: 0,
    viewer: { canMoveToReplacement: false, showFollowUpBanner: false },
    ...overrides,
  };
}

beforeEach(() => {
  mocks.view = view();
  mocks.viewError = null;
  mocks.candidates = [];
  mocks.chips = [];
  mocks.decision = { ownerId: "cowner0000000000000000001", status: "DECIDED" };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("DeliveryChip", () => {
  it("says No tasks, done over total, or Delivered, in words", () => {
    const { rerender } = render(<DeliveryChipView chip={{ total: 0, done: 0, delivered: false }} />);
    expect(screen.getByText("No tasks")).toBeTruthy();
    rerender(<DeliveryChipView chip={{ total: 5, done: 2, delivered: false }} />);
    expect(screen.getByText("2/5 tasks")).toBeTruthy();
    rerender(<DeliveryChipView chip={{ total: 5, done: 4, delivered: true }} />);
    expect(screen.getByText("Delivered")).toBeTruthy();
    expect(screen.getByText("Delivery:")).toBeTruthy();
  });

  it("uses the list's chip, waits while it loads, and asks for its own without one", () => {
    const { container, rerender } = render(<DeliveryChip workspaceId={W} decisionId={D} chip={null} />);
    expect(container.textContent).toBe("");
    rerender(<DeliveryChip workspaceId={W} decisionId={D} chip={{ decisionId: D, total: 3, done: 1, canceled: 0, delivered: false }} />);
    expect(screen.getByText("1/3 tasks")).toBeTruthy();
    mocks.chips = [{ decisionId: D, total: 2, done: 2, canceled: 0, delivered: true }];
    rerender(<DeliveryChip workspaceId={W} decisionId={D} />);
    expect(screen.getByText("Delivered")).toBeTruthy();
  });
});

describe("DeliveryPanel", () => {
  it("counts progress over tasks that are not canceled", () => {
    expect(progressText({ total: 5, done: 3, canceled: 1 })).toBe("3 of 4 done · 1 canceled");
    expect(progressText({ total: 2, done: 0, canceled: 0 })).toBe("0 of 2 done");
  });

  it("shows the empty state with follow-ups and Add task", () => {
    mocks.candidates = [{ line: "Add the index", normalized: "add the index" }];
    render(<ChakraProvider value={uiSystem}><DeliveryPanel workspaceId={W} decisionId={D} /></ChakraProvider>);
    expect(screen.getByRole("heading", { name: "Delivery" })).toBeTruthy();
    expect(screen.getByText("No tasks serve this decision yet.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add task" })[0]!);
    expect(mocks.taskForm).toHaveBeenCalledWith({ decisionId: D });
    fireEvent.click(screen.getByRole("button", { name: "Create tasks from follow-ups" }));
    expect(screen.getByRole("dialog", { name: "Create tasks from follow-ups" })).toBeTruthy();
  });

  it("lists progress, counts per status, tasks with status in words, projects and task pull requests", () => {
    mocks.view = view({
      summary: { total: 3, done: 1, canceled: 1, byStatus: byStatus({ IN_PROGRESS: 1, DONE: 1, CANCELED: 1 }), delivered: false, deliveredAt: null },
      tasks: [task(3, "IN_PROGRESS", { assignee: { id: "u1", label: "Sam Okoro", avatarKey: null, member: true }, dueOn: new Date("2027-02-04T00:00:00Z") }), task(1, "DONE"), task(2, "CANCELED")],
      projects: [{ id: "cproject1", name: "Search", icon: null, status: "ACTIVE", total: 4, done: 1 }],
      links: [
        { id: "l1", kind: "PULL_REQUEST", repoFullName: "acme/web", number: 7, sha: null, title: "Add index", url: "https://github.com/acme/web/pull/7", state: "OPEN", reviewRequested: true, author: { login: "sam", member: null }, taskKey: "COM-3" },
        { id: "l2", kind: "PULL_REQUEST", repoFullName: "acme/web", number: 9, sha: null, title: "Decision link", url: "https://github.com/acme/web/pull/9", state: "MERGED", reviewRequested: false, author: { login: null, member: null }, taskKey: null },
      ],
    });
    render(<ChakraProvider value={uiSystem}><DeliveryPanel workspaceId={W} decisionId={D} /></ChakraProvider>);
    expect(screen.getByText("1 of 2 done · 1 canceled")).toBeTruthy();
    expect(screen.getByText("1/3 tasks")).toBeTruthy();
    const statuses = screen.getByRole("list", { name: "Tasks by status" });
    expect(within(statuses).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["In progress1", "Done1", "Canceled1"]);
    const tasks = screen.getByRole("table", { name: "Tasks serving this decision" });
    const rows = within(tasks).getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByRole("link", { name: "Task 3" }).getAttribute("href")).toBe(`/workspace/${W}/tasks/COM-3`);
    expect(rows[0]!.textContent).toContain("Sam Okoro");
    expect(rows[0]!.textContent).toContain("In progress");
    expect(rows[0]!.textContent).toContain("4 Feb");
    const project = within(screen.getByRole("table", { name: "Projects serving this decision" })).getAllByRole("row")[1]!;
    expect(within(project).getByRole("link", { name: "Search" }).getAttribute("href")).toBe(`/workspace/${W}/projects/cproject1`);
    expect(project.textContent).toContain("Active");
    expect(project.textContent).toContain("1 of 4 tasks");
    expect(screen.getByRole("button", { name: "Actions for COM-3 Task 3" })).toBeTruthy();
    const pulls = screen.getByRole("table", { name: "Pull requests from its tasks" });
    expect(within(pulls).getAllByRole("row")).toHaveLength(2);
    expect(within(pulls).getByText("In review")).toBeTruthy();
  });

  it("says when it was delivered", () => {
    mocks.view = view({ summary: { total: 1, done: 1, canceled: 0, byStatus: byStatus({ DONE: 1 }), delivered: true, deliveredAt: new Date(2027, 0, 4, 12) }, tasks: [task(1, "DONE")] });
    render(<ChakraProvider value={uiSystem}><DeliveryPanel workspaceId={W} decisionId={D} /></ChakraProvider>);
    expect(screen.getByRole("status").textContent).toBe("Delivered on 4 Jan");
  });

  it("offers moving a replaced decision's open tasks to its owner or a manager", () => {
    mocks.view = view({
      decision: { id: D, number: 7, question: "Use Postgres?", status: "SUPERSEDED", deliveredAt: null, replacement: { id: "cnext", number: 8, question: "Use Elastic?" } },
      summary: { total: 3, done: 0, canceled: 0, byStatus: byStatus({ TODO: 3 }), delivered: false, deliveredAt: null },
      tasks: [task(1, "TODO"), task(2, "TODO"), task(3, "TODO")],
      openOnReplaced: 3,
      viewer: { canMoveToReplacement: true, showFollowUpBanner: false },
    });
    render(<ChakraProvider value={uiSystem}><DeliveryPanel workspaceId={W} decisionId={D} /></ChakraProvider>);
    expect(screen.getByText(/This decision was replaced\. 3 open tasks still point at it\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add task" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move tasks to the new decision" }));
    const dialog = screen.getByRole("dialog", { name: "Move open tasks?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move tasks" }));
    expect(mocks.move.mock.calls[0]![0]).toEqual({ workspaceId: W, decisionId: D });
  });

  it("stays out of the way until the work rows are on this server", () => {
    mocks.view = undefined;
    mocks.viewError = { data: { code: "SERVICE_UNAVAILABLE" } };
    const { container } = render(<DeliveryPanel workspaceId={W} decisionId={D} />);
    expect(container.textContent).toBe("");
  });
});

describe("FollowUpsDialog", () => {
  it("lists one draft per line, edits titles, assigns all to the owner and creates the chosen ones once", () => {
    mocks.candidates = [{ line: "Add the index", normalized: "add the index" }, { line: "Tell support", normalized: "tell support" }];
    const onClose = vi.fn();
    render(<FollowUpsDialog workspaceId={W} decisionId={D} onClose={onClose} />);
    const drafts = screen.getByRole("list", { name: "Follow-up drafts" });
    expect(within(drafts).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Title for “Add the index”" }), { target: { value: "Add the GIN index" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign all to the owner" }));
    expect((screen.getByRole("combobox", { name: "Assignee for “Tell support”" }) as HTMLSelectElement).value).toBe("cowner0000000000000000001");
    fireEvent.click(screen.getByRole("checkbox", { name: "Include: Tell support" }));
    fireEvent.click(screen.getByRole("button", { name: "Create 1 task" }));
    const [input] = mocks.create.mock.calls[0]!;
    expect(input).toMatchObject({ workspaceId: W, decisionId: D, projectId: null, cycleId: null, drafts: [{ line: "Add the index", title: "Add the GIN index", assigneeId: "cowner0000000000000000001", dueOn: null }] });
    expect(input.idempotencyKey).toMatch(/^fu-/);
    // A second press reuses the key.
    fireEvent.click(screen.getByRole("button", { name: "Create 1 task" }));
    expect(mocks.create.mock.calls[1]![0].idempotencyKey).toBe(input.idempotencyKey);
    // Projects and cycles are not on this server yet: no fields for them.
    expect(screen.queryByLabelText("Project for all")).toBeNull();
  });

  it("refuses to create nothing or an untitled task", () => {
    mocks.candidates = [{ line: "Add the index", normalized: "add the index" }];
    render(<FollowUpsDialog workspaceId={W} decisionId={D} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Title for “Add the index”" }), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create 1 task" }));
    expect(screen.getByText("Give every chosen task a title.")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("is a record action only while there are candidates and the decision is not replaced", () => {
    const menu = () => <ChakraProvider value={uiSystem}><Menu.Root open><Menu.Content><FollowUpsAction workspaceId={W} decisionId={D} /></Menu.Content></Menu.Root></ChakraProvider>;
    const item = () => screen.queryByRole("menuitem", { name: "Create tasks from follow-ups" });
    const { rerender } = render(menu());
    expect(item()).toBeNull();
    mocks.candidates = [{ line: "Add the index", normalized: "add the index" }];
    rerender(menu());
    expect(item()).toBeTruthy();
    mocks.decision = { ownerId: null, status: "SUPERSEDED" };
    rerender(menu());
    expect(item()).toBeNull();
  });
});

describe("FollowUpBanner", () => {
  it("shows only when the server says so, and Not now dismisses it", () => {
    const { container, rerender } = render(<FollowUpBanner workspaceId={W} decisionId={D} />);
    expect(container.textContent).toBe("");
    mocks.view = view({ viewer: { canMoveToReplacement: false, showFollowUpBanner: true } });
    mocks.candidates = [{ line: "Add the index", normalized: "add the index" }];
    rerender(<FollowUpBanner workspaceId={W} decisionId={D} />);
    expect(screen.getByRole("heading", { name: "Turn the follow-ups into tasks?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(mocks.dismiss.mock.calls[0]![0]).toEqual({ workspaceId: W, decisionId: D });
    fireEvent.click(screen.getByRole("button", { name: "Create tasks" }));
    expect(screen.getByRole("dialog", { name: "Create tasks from follow-ups" })).toBeTruthy();
  });
});
