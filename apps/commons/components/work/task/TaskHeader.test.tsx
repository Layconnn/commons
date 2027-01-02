import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskDetail } from "@repo/validators/task";

const mocks = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({
      task: { get: { invalidate: vi.fn() }, history: { invalidate: vi.fn() }, list: { invalidate: vi.fn() }, mine: { invalidate: vi.fn() } },
    }),
    task: {
      update: { useMutation: () => ({ mutateAsync: mocks.update, isPending: false }) },
      delete: { useMutation: () => ({ mutateAsync: mocks.remove, isPending: false, error: null, reset: vi.fn() }) },
    },
  },
}));

import { TaskDescription } from "./TaskDescription";
import { TaskHeader } from "./TaskHeader";
import { TaskMenu } from "./TaskMenu";

// The task page header, description and menu (work FRD, F3.1, F3.5, FR-9,
// FR-14): title and description edited in place with the version they
// started from and a visible save state; Delete only for those who may.

const updatedAt = new Date("2027-01-02T10:00:00Z");

function task(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "t1", workspaceId: "w1", key: "COM-42", number: 42, title: "Add search index", status: "TODO", priority: "NONE", estimate: null, position: "a0",
    assignee: null, dueOn: null, decision: null, teamId: null, project: { id: "p1", name: "Search", icon: null }, cycle: null, pullRequest: null,
    createdAt: updatedAt, updatedAt, description: "", createdBy: { id: "ada", label: "Ada", ruleId: null }, source: null,
    startedAt: null, completedAt: null, canceledAt: null, prefixes: { current: "COM", aliases: [] }, viewer: { canDelete: false }, ...overrides,
  };
}

describe("TaskHeader", () => {
  beforeEach(() => { mocks.update.mockReset(); mocks.remove.mockReset(); mocks.push.mockReset(); });
  afterEach(() => cleanup());

  it("shows breadcrumbs, the key with Copy key, and the title", () => {
    render(<TaskHeader workspaceId="w1" task={task()} actions={null} />);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.querySelector("a[href='/workspace/w1/tasks']")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search" }).getAttribute("href")).toBe("/workspace/w1/projects/p1");
    expect(screen.getByRole("button", { name: "Copy key COM-42" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Add search index" })).toBeTruthy();
  });

  it("renames in place with the version it started from, and says Saved", async () => {
    mocks.update.mockResolvedValue({});
    render(<TaskHeader workspaceId="w1" task={task()} actions={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const field = screen.getByRole("textbox", { name: "Task title" }) as HTMLInputElement;
    await userEvent.clear(field);
    await userEvent.type(field, "Add a search index{Enter}");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ workspaceId: "w1", taskId: "t1", expectedUpdatedAt: updatedAt, title: "Add a search index" }));
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Task title" })).toBeNull();
  });

  it("keeps the draft and says why when the save is refused", async () => {
    mocks.update.mockRejectedValue(new Error("Someone else changed this task. Reload to see their change."));
    render(<TaskHeader workspaceId="w1" task={task()} actions={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const field = screen.getByRole("textbox", { name: "Task title" }) as HTMLInputElement;
    await userEvent.clear(field);
    await userEvent.type(field, "Mine{Enter}");
    expect(await screen.findByText(/Not saved: Someone else changed this task/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Task title" }) as HTMLInputElement).value).toBe("Mine");
  });

  it("cancels with Escape and does not save an empty title", async () => {
    render(<TaskHeader workspaceId="w1" task={task()} actions={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const field = screen.getByRole("textbox", { name: "Task title" }) as HTMLInputElement;
    await userEvent.clear(field);
    expect(screen.getByText("Give the task a title.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("heading", { level: 1, name: "Add search index" })).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("TaskDescription", () => {
  beforeEach(() => mocks.update.mockReset());
  afterEach(() => cleanup());

  it("offers to add a description and saves it with the version it started from", async () => {
    mocks.update.mockResolvedValue({});
    render(<TaskDescription workspaceId="w1" task={task()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a description…" }));
    const field = screen.getByRole("textbox", { name: "Description" });
    await userEvent.type(field, "Index **titles** first");
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ workspaceId: "w1", taskId: "t1", expectedUpdatedAt: updatedAt, description: "Index **titles** first" }));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("renders Markdown and edits it", () => {
    render(<TaskDescription workspaceId="w1" task={task({ description: "Index **titles** first" })} />);
    expect(screen.getByText("titles").tagName).toBe("STRONG");
    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    expect((screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement).value).toBe("Index **titles** first");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
  });
});

describe("TaskMenu", () => {
  beforeEach(() => { mocks.remove.mockReset(); mocks.push.mockReset(); });
  afterEach(() => cleanup());

  it("offers Copy link to everyone and Delete only to those who may", () => {
    render(<TaskMenu workspaceId="w1" task={task()} />);
    fireEvent.click(screen.getByRole("button", { name: "More actions for COM-42" }));
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete task" })).toBeNull();
  });

  it("confirms with the key, deletes and goes back to Tasks", async () => {
    mocks.remove.mockResolvedValue({ ok: true });
    render(<TaskMenu workspaceId="w1" task={task({ viewer: { canDelete: true } })} />);
    fireEvent.click(screen.getByRole("button", { name: "More actions for COM-42" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete task" }));
    expect(screen.getByRole("dialog", { name: "Delete COM-42?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete COM-42" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: "w1", taskId: "t1" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/workspace/w1/tasks"));
  });
});
