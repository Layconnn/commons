import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RULE_TRIGGERS, type AutomationRunView, type AutomationView } from "@repo/validators/automation";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

// The Automations page, builder, log and template offer (work FRD, F15,
// FR-61 to FR-69, NFR-5).

const W = "c000000000000000000000001";
const ADA = "c000000000000000000000009";
const PROJECT = "c000000000000000000000055";
const CHANNEL = "c000000000000000000000066";
const RULE = "c000000000000000000000077";

const mocks = vi.hoisted(() => ({
  params: "",
  rules: [] as unknown[],
  runs: [] as unknown[],
  templates: [] as unknown[],
  role: "OWNER",
  create: vi.fn(),
  update: vi.fn(),
  setEnabled: vi.fn(),
  reorder: vi.fn(),
  replace: vi.fn(),
  github: { configured: true, connections: [] as unknown[], canManage: true },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.params),
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/lib/trpc/api-client", () => {
  const invalidate = { invalidate: vi.fn() };
  const query = (data: () => unknown) => ({ useQuery: () => ({ data: data(), isLoading: false, error: null, isFetching: false, refetch: vi.fn() }) });
  return {
    trpc: {
      useUtils: () => ({ automation: { list: invalidate, get: invalidate, runs: invalidate } }),
      automation: {
        list: query(() => mocks.rules),
        runs: query(() => mocks.runs),
        templates: query(() => mocks.templates),
        create: { useMutation: () => ({ mutateAsync: mocks.create, isPending: false }) },
        update: { useMutation: () => ({ mutateAsync: mocks.update, isPending: false }) },
        setEnabled: { useMutation: () => ({ mutate: mocks.setEnabled, isPending: false }) },
        reorder: { useMutation: () => ({ mutate: mocks.reorder, isPending: false }) },
        delete: { useMutation: () => ({ mutate: vi.fn(), isPending: false, error: null }) },
      },
      workspace: {
        listMembers: query(() => ({ items: [{ userId: ADA, user: { name: "Ada Lovelace", username: "ada" } }] })),
        getById: query(() => ({ name: "Acme", viewerRole: mocks.role })),
      },
      project: { list: query(() => [{ id: PROJECT, name: "Search revamp" }]) },
      channel: { browse: query(() => [{ id: CHANNEL, name: "eng" }]) },
      github: { status: query(() => mocks.github) },
    },
  };
});

import { automationTemplates } from "@/lib/work/automation-templates";

import { AutomationsPage } from "./AutomationsPage";
import { GitHubTemplatesOffer } from "./GitHubTemplatesOffer";
import { RuleBuilder } from "./RuleBuilder";
import { RuleLog } from "./RuleLog";
import { GROUPED_TRIGGERS, validateDraft, withTrigger, type BuilderOptions } from "./ruleDraft";

const wrap = (node: React.ReactNode) => render(<ChakraProvider value={uiSystem}>{node}</ChakraProvider>);
const options: BuilderOptions = { members: [{ id: ADA, label: "Ada Lovelace" }], projects: [{ id: PROJECT, label: "Search revamp" }], channels: [{ id: CHANNEL, label: "eng" }] };

function rule(overrides: Partial<AutomationView> = {}): AutomationView {
  return {
    id: RULE, name: "Done on merge", enabled: true, trigger: "PR_MERGED",
    conditions: [{ type: "prCloses" }], actions: [{ type: "setStatus", value: "DONE" }],
    summary: "When a pull request is merged, if it closes the task, then set status to Done.",
    position: "50", createdBy: "Olu Owner", failureStreak: 0, lastRunAt: null, lastError: null, runs30d: 3, problems: [],
    viewer: { canManage: true }, ...overrides,
  };
}

beforeEach(() => {
  mocks.params = "";
  mocks.rules = [];
  mocks.runs = [];
  mocks.templates = [];
  mocks.role = "OWNER";
  mocks.create.mockReset().mockResolvedValue({ id: RULE });
  mocks.update.mockReset().mockResolvedValue({ id: RULE });
  mocks.setEnabled.mockReset();
  mocks.reorder.mockReset();
  mocks.replace.mockReset();
  mocks.github = { configured: true, connections: [], canManage: true };
});
afterEach(cleanup);

describe("the builder's draft (FR-62 to FR-65)", () => {
  it("groups every trigger once", () => {
    expect([...GROUPED_TRIGGERS].sort()).toEqual([...RULE_TRIGGERS].sort());
  });

  it("drops what doesn't fit a new trigger and keeps one action", () => {
    const { draft, dropped } = withTrigger({
      name: "x", trigger: "PR_MERGED", conditions: [{ type: "prCloses" }, { type: "priority", op: "is", value: "HIGH" }],
      actions: [{ type: "setStatus", value: "DONE" }],
    }, "DECISION_DELIVERED", options);
    expect(dropped).toBe(3);
    expect(draft.conditions).toEqual([]);
    expect(draft.actions).toEqual([{ type: "createFollowUpTasks" }]);
  });

  it("turns empty choices and schema problems into messages by row", () => {
    const result = validateDraft({
      name: " ", trigger: "TASK_CREATED", conditions: [{ type: "repository", repo: "" }],
      actions: [{ type: "notify", who: { kind: "member", userId: "" }, message: "" }, { type: "postInChannel", conversationId: "", message: "" }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.name).toBe("Name the rule.");
    expect(result.errors["conditions.0"]).toBe("Name the repository as owner/name.");
    expect(result.errors["actions.0"]).toBe("Write a message.");
    expect(result.errors["actions.1"]).toBe("Choose a channel.");
    const ok = validateDraft({ name: "Triage", trigger: "TASK_CREATED", conditions: [], actions: [{ type: "setPriority", value: "HIGH" }] });
    expect(ok.ok).toBe(true);
  });
});

describe("RuleBuilder (F15.2)", () => {
  it("reads as a sentence, validates inline and saves a valid rule, off unless asked", async () => {
    const onClose = vi.fn();
    wrap(<RuleBuilder workspaceId={W} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "New rule" });
    expect(within(dialog).getByText("When a task is created, then set priority to High.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save rule" }));
    expect(await within(dialog).findByText("Name the rule.")).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toBe("Fix the highlighted parts of the rule.");
    expect(mocks.create).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Review ping" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Trigger" }), { target: { value: "TASK_STATUS_CHANGED" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "To" }), { target: { value: "IN_REVIEW" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Action 1" }), { target: { value: "notify" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Action 1 message" }), { target: { value: "Please review {task}" } });
    expect(within(dialog).getByText("When a task's status changes to In review, then notify the assignee.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save rule" }));
    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0]).toEqual({
      workspaceId: W,
      enabled: false,
      rule: {
        name: "Review ping", trigger: "TASK_STATUS_CHANGED",
        conditions: [{ type: "statusChange", from: null, to: "IN_REVIEW" }],
        actions: [{ type: "notify", who: { kind: "assignee" }, message: "Please review {task}" }],
      },
    });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("offers only the conditions a trigger has, names projects and warns when GitHub isn't connected", () => {
    wrap(<RuleBuilder workspaceId={W} onClose={vi.fn()} template={{ name: "Done on merge", trigger: "PR_MERGED", conditions: [{ type: "prCloses" }], actions: [{ type: "moveToProject", projectId: PROJECT }] }} />);
    const dialog = screen.getByRole("dialog", { name: "New rule" });
    const kinds = within(within(dialog).getByRole("combobox", { name: "Condition 1" })).getAllByRole("option").map((option) => option.textContent);
    expect(kinds).toContain("Pull request closes the task");
    expect(kinds).toContain("Repository");
    expect(within(dialog).getByText("When a pull request is merged, if it closes the task, then move it to Search revamp.")).toBeTruthy();
    expect(within(dialog).getByText("Pull request triggers run once GitHub is connected in workspace settings.")).toBeTruthy();
  });
});

describe("AutomationsPage (F15.1, FR-61)", () => {
  it("shows managers the empty state with templates; members read only", () => {
    wrap(<AutomationsPage workspaceId={W} />);
    expect(screen.getByRole("heading", { level: 1, name: "Automations" })).toBeTruthy();
    expect(screen.getByText(/No rules yet\. Start from a template\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Browse templates" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "New rule" }).length).toBeGreaterThan(0);
    cleanup();

    mocks.role = "MEMBER";
    wrap(<AutomationsPage workspaceId={W} />);
    expect(screen.queryByRole("button", { name: "New rule" })).toBeNull();
    expect(screen.getByText(/Owners and admins create rules\./)).toBeTruthy();
  });

  it("lists rules with their summary, state and runs; managers switch, reorder and open one", async () => {
    mocks.rules = [rule(), rule({ id: "c000000000000000000000078", name: "Triage", enabled: false, trigger: "TASK_CREATED", summary: "When a task is created, then set priority to High.", runs30d: 0 })];
    wrap(<AutomationsPage workspaceId={W} />);
    const table = screen.getByRole("table", { name: "Rules" });
    const first = within(table).getAllByRole("row")[1]!;
    expect(within(first).getByText("On")).toBeTruthy();
    expect(within(first).getByText("Hasn't run yet")).toBeTruthy();
    expect(within(table).getByText("When a task is created, then set priority to High.")).toBeTruthy();
    expect(within(await openRowMenu("Done on merge")).getAllByRole("menuitem").map((entry) => entry.textContent?.trim())).toEqual(["View rule", "View log", "Edit", "Turn off", "Change run order", "Copy link", "Delete"]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Turn off" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Turn off this rule?" })).getByRole("button", { name: "Turn off" }));
    expect(mocks.setEnabled.mock.calls[0]![0]).toEqual({ workspaceId: W, automationId: RULE, enabled: false });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await chooseRowAction("Triage", "Change run order");
    const order = await screen.findByRole("dialog", { name: "Change run order" });
    fireEvent.change(within(order).getByRole("combobox", { name: "Runs" }), { target: { value: "0" } });
    fireEvent.click(within(order).getByRole("button", { name: "Save order" }));
    expect(mocks.reorder).toHaveBeenCalledWith({ workspaceId: W, automationId: "c000000000000000000000078", beforeId: null, afterId: RULE });
    expect(screen.getByText("Triage moved to position 1 of 2.")).toBeTruthy();

    fireEvent.click(within(first).getByRole("button", { name: "Done on merge" }));
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${W}/automations?rule=${RULE}`, { scroll: false });
  });

  it("shows the chosen rule with the turned-off notice and its problems", () => {
    mocks.params = `rule=${RULE}`;
    mocks.rules = [rule({ enabled: false, failureStreak: 5, lastError: "#eng is archived.", problems: ["#eng is archived."] })];
    wrap(<AutomationsPage workspaceId={W} />);
    const detail = screen.getByRole("region", { name: "Done on merge" });
    expect(within(detail).getByText("This rule was turned off after 5 failed runs. Last error: #eng is archived.")).toBeTruthy();
    expect(within(detail).getByText("This rule needs a fix")).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(within(detail).getByText("A pull request is merged")).toBeTruthy();
    expect(within(detail).getByText("It closes the task")).toBeTruthy();
  });
});

describe("RuleLog (F15.3, FR-68)", () => {
  it("lists runs with words for outcomes and links task keys", () => {
    mocks.runs = [
      { id: "r1", trigger: "PR_MERGED", subjectLabel: "COM-42", outcome: "DONE", detail: "Set status to Done", actionCount: 1, at: new Date("2027-01-02T10:00:00Z") },
      { id: "r2", trigger: "PR_MERGED", subjectLabel: "COM-43", outcome: "FAILED", detail: "The project this rule moves tasks to was deleted.", actionCount: 0, at: new Date("2027-01-02T09:00:00Z") },
    ] satisfies AutomationRunView[];
    wrap(<RuleLog workspaceId={W} automationId={RULE} ruleName="Done on merge" />);
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "COM-42" }).getAttribute("href")).toBe(`/workspace/${W}/tasks/COM-42`);
    expect(within(table).getByText("Done")).toBeTruthy();
    expect(within(table).getByText("Failed")).toBeTruthy();
    expect(within(table).getByText("The project this rule moves tasks to was deleted.")).toBeTruthy();
    expect(screen.getByText("2 runs in the last 30 days.")).toBeTruthy();
  });

  it("says when a rule hasn't run", () => {
    wrap(<RuleLog workspaceId={W} automationId={RULE} ruleName="Done on merge" />);
    expect(screen.getByText("This rule hasn't run yet.")).toBeTruthy();
  });
});

describe("GitHubTemplatesOffer (FR-69)", () => {
  it("offers managers of a connected workspace both pull request rules in one step", async () => {
    mocks.github = { configured: true, connections: [{ id: "g1", accountLogin: "acme", accountType: "Organization", suspended: false, repositoryCount: 2 }], canManage: true };
    mocks.templates = automationTemplates({ channelId: CHANNEL, userId: ADA });
    wrap(<GitHubTemplatesOffer workspaceId={W} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn on both" }));
    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls.map(([input]) => [input.rule.trigger, input.enabled])).toEqual([["PR_OPENED", true], ["PR_MERGED", true]]);
    expect(await screen.findByText("Pull request rules are on")).toBeTruthy();
  });

  it("stays away without a connection, for members, and once a pull request rule exists", () => {
    mocks.templates = automationTemplates({ channelId: CHANNEL, userId: ADA });
    const { container } = wrap(<GitHubTemplatesOffer workspaceId={W} />);
    expect(container.textContent).toBe("");
    cleanup();
    mocks.github = { configured: true, connections: [{ id: "g1" }], canManage: true };
    mocks.rules = [rule()];
    const again = wrap(<GitHubTemplatesOffer workspaceId={W} />);
    expect(again.container.textContent).toBe("");
  });
});
