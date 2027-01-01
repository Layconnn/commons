import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";

import type { MyTasksResult, TaskListItem } from "@repo/validators/task";

// Tasks on the client (work FRD, F1, F2, FR-1, FR-2, FR-5, FR-6, FR-8,
// FR-11, FR-13; NFR-5): the listbox menus, quick edits on a focused row, the
// task form and its C shortcut, the list's groups, My tasks, Done in Needs
// you, the prefix setting and the Cmd-K items.

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  setPrefix: vi.fn(),
  push: vi.fn(),
  done: vi.fn(),
  invalidate: vi.fn(),
  mine: { data: undefined as MyTasksResult | undefined, isLoading: false, error: null, isFetching: false, refetch: vi.fn() },
  prefix: { data: { prefix: "ACM", proposed: "ACM", aliases: ["OLD"], canChange: true } as { prefix: string | null; proposed: string; aliases: string[]; canChange: boolean } | undefined },
  list: { data: undefined as unknown, isLoading: false, error: null, isFetching: false, hasNextPage: false, isFetchingNextPage: false, refetch: vi.fn(), fetchNextPage: vi.fn() },
}));

const mutation = (mutate: (...args: unknown[]) => void) => ({ mutate, isPending: false, error: null });

vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("@/hooks/useTask", () => ({
  taskError: (error: unknown, fallback: string) => (error ? fallback : null),
  useTaskActions: () => ({ create: mutation(mocks.create), update: mutation(mocks.update), bulkUpdate: mutation(vi.fn()), remove: mutation(vi.fn()), setPrefix: mutation(mocks.setPrefix) }),
  useMemberOptions: () => ({ data: { items: [
    { userId: "u1", user: { name: "Ada Lovelace", username: "ada", avatarKey: null } },
    { userId: "u2", user: { name: "Sam Okoro", username: "sam", avatarKey: null } },
  ] } }),
  useViewerId: () => "u1",
  useDecisionOptions: () => ({ data: [], isFetching: false }),
  useMyTasks: () => mocks.mine,
  useTaskPrefix: () => mocks.prefix,
  useTaskList: () => mocks.list,
}));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({ useMentionMembers: () => ({ data: [], isFetching: false, isError: false }) }));
vi.mock("@/components/pages/meeting/useMeeting", () => ({
  useTaskDone: () => ({ mutate: mocks.done, isPending: false, error: null }),
  meetingError: (error: unknown, fallback: string) => (error ? fallback : null),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ task: { mine: { invalidate: mocks.invalidate } } }),
    project: { list: { useQuery: () => ({ data: undefined }) } },
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { taskItems } from "./commands";
import { ListboxMenu } from "./ListboxMenu";
import { MyTasks } from "./MyTasks";
import { PrefixSetting } from "./PrefixSetting";
import { TaskForm, useCreateTaskShortcut } from "./TaskForm";
import { TaskList, sectionsOf } from "./TaskList";
import { TaskNeedActions } from "./TaskNeedActions";
import { TaskRow } from "./TaskRow";

const now = new Date();
const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const days = (count: number) => new Date(today.getTime() + count * 86_400_000);

let counter = 0;
const item = (overrides: Partial<TaskListItem> = {}): TaskListItem => {
  counter += 1;
  return {
    id: `ctask${counter}`, workspaceId: "w1", key: `ACM-${counter}`, number: counter, title: `Task ${counter}`, status: "TODO", priority: "NONE",
    estimate: null, position: String(50 + counter), assignee: null, dueOn: null, decision: null, project: null, cycle: null, pullRequest: null,
    createdAt: now, updatedAt: now, ...overrides,
  };
};

beforeEach(() => {
  mocks.mine.data = undefined;
  mocks.list.data = undefined;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("ListboxMenu", () => {
  function Menu({ multiple = false }: { multiple?: boolean }) {
    const [value, setValue] = useState<string>("b");
    const [values, setValues] = useState<string[]>([]);
    return <ListboxMenu<string>
      label="Status of ACM-1"
      value={multiple ? null : value}
      multiple={multiple}
      isSelected={multiple ? (option) => values.includes(option) : undefined}
      options={[{ value: "a", label: "Backlog" }, { value: "b", label: "Todo" }, { value: "c", label: "Done" }]}
      onChange={(next) => (multiple ? setValues((current) => (current.includes(next) ? current.filter((entry) => entry !== next) : [...current, next])) : setValue(next))}
      filterPlaceholder={multiple ? undefined : "Filter"}
      trigger={<span>{value}</span>}
    />;
  }

  it("opens on Down, moves with the arrows, picks with Enter and gives focus back", () => {
    render(<Menu />);
    const button = screen.getByRole("button", { name: "Status of ACM-1" });
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const list = screen.getByRole("listbox", { name: "Status of ACM-1" });
    expect(within(list).getByRole("option", { name: "Todo" }).getAttribute("aria-selected")).toBe("true");
    const filter = screen.getByRole("combobox", { name: "Filter: Status of ACM-1" });
    expect(document.activeElement).toBe(filter);
    fireEvent.keyDown(filter, { key: "ArrowDown" });
    fireEvent.keyDown(filter, { key: "Enter" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(button.textContent).toBe("c");
    expect(document.activeElement).toBe(button);
  });

  it("filters by the typed words and closes on Escape", () => {
    render(<Menu />);
    fireEvent.click(screen.getByRole("button", { name: "Status of ACM-1" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "don" } });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Done"]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("toggles several values and stays open for filters", () => {
    render(<Menu multiple />);
    fireEvent.click(screen.getByRole("button", { name: "Status of ACM-1" }));
    const list = screen.getByRole("listbox");
    expect(list.getAttribute("aria-multiselectable")).toBe("true");
    fireEvent.click(within(list).getByRole("option", { name: "Backlog" }));
    fireEvent.click(within(list).getByRole("option", { name: "Done" }));
    expect(within(list).getAllByRole("option").map((option) => option.getAttribute("aria-selected"))).toEqual(["true", "false", "true"]);
  });
});

describe("TaskRow quick edits (FR-6)", () => {
  it("opens status, priority, assignee and due menus with S, P, A and D, and Enter opens the task", () => {
    const onChange = vi.fn();
    const first = item({ title: "Ship search" });
    const second = item();
    render(<ul><TaskRow task={first} onChange={onChange} focusable /><TaskRow task={second} onChange={onChange} focusable={false} /></ul>);
    const row = screen.getByRole("listitem", { name: `${first.key}: Ship search` });
    expect(row.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(row, { key: "s" });
    fireEvent.click(within(screen.getByRole("listbox", { name: `Status of ${first.key}: Todo` })).getByRole("option", { name: "Done" }));
    expect(onChange).toHaveBeenCalledWith(first, { status: "DONE" });

    fireEvent.keyDown(row, { key: "p" });
    fireEvent.click(within(screen.getByRole("listbox", { name: `Priority of ${first.key}: No priority` })).getByRole("option", { name: "Urgent" }));
    expect(onChange).toHaveBeenLastCalledWith(first, { priority: "URGENT" });

    fireEvent.keyDown(row, { key: "a" });
    fireEvent.click(within(screen.getByRole("listbox", { name: `Assignee of ${first.key}: No one` })).getByRole("option", { name: /Sam Okoro/ }));
    expect(onChange).toHaveBeenLastCalledWith(first, { assigneeId: "u2" });

    fireEvent.keyDown(row, { key: "d" });
    fireEvent.click(within(screen.getByRole("listbox", { name: `Due date of ${first.key}: No due date` })).getByRole("option", { name: "Today" }));
    expect(onChange).toHaveBeenLastCalledWith(first, { dueOn: today.toISOString().slice(0, 10) });

    fireEvent.keyDown(row, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/w1/tasks/${first.key}`);
    row.focus();
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("listitem", { name: `${second.key}: ${second.title}` }));
  });

  it("names state in words: overdue, pull request, decision", () => {
    const task = item({ dueOn: days(-2), decision: { id: "d1", number: 7, question: "Use Postgres?", status: "DECIDED" }, pullRequest: { state: "OPEN", reviewRequested: true } });
    render(<ul><TaskRow task={task} onChange={vi.fn()} focusable /></ul>);
    expect(screen.getByRole("button", { name: new RegExp(`Due date of ${task.key}: .*, overdue`) })).toBeTruthy();
    expect(screen.getByText("In review")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Decision: D7" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
  });
});

describe("TaskForm (F1, FR-1, FR-17)", () => {
  it("asks for a title, creates with Ctrl+Enter, and says it was created with Open", () => {
    const onClose = vi.fn();
    const { rerender } = render(<TaskForm workspaceId="w1" open onClose={onClose} defaults={{ status: "IN_PROGRESS", decisionId: null }} />);
    const dialog = screen.getByRole("dialog", { name: "New task" });
    expect(within(dialog).getByText("Which decision does this serve?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create task" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Give the task a title.");
    expect(mocks.create).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "  Add the index  " } });
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Title" }), { key: "Enter", ctrlKey: true });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const [input, options] = mocks.create.mock.calls[0]! as [Record<string, unknown>, { onSuccess: (task: unknown) => void }];
    expect(input).toMatchObject({ workspaceId: "w1", title: "Add the index", status: "IN_PROGRESS", priority: "NONE", assigneeId: null, decisionId: null });
    expect(typeof input.idempotencyKey).toBe("string");
    act(() => options.onSuccess({ id: "t1", key: "ACM-7", number: 7 }));
    expect(onClose).toHaveBeenCalled();
    rerender(<TaskForm workspaceId="w1" open={false} onClose={onClose} />);
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("ACM-7 created");
    expect(within(notice).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/workspace/w1/tasks/ACM-7");
  });

  it("stays open for the next task with Create more", () => {
    const onClose = vi.fn();
    render(<TaskForm workspaceId="w1" open onClose={onClose} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Create more" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "One" } });
    fireEvent.submit(screen.getByRole("form", { name: "New task" }));
    const [, options] = mocks.create.mock.calls[0]! as [unknown, { onSuccess: (task: unknown) => void }];
    act(() => options.onSuccess({ id: "t1", key: "ACM-8", number: 8 }));
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("status").textContent).toContain("ACM-8 created");
  });

  it("opens with C unless the person is typing", () => {
    const onOpen = vi.fn();
    function Page() { useCreateTaskShortcut(onOpen); return <input aria-label="Notes" />; }
    render(<Page />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Notes" }), { key: "c" });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "c", metaKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "c" });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("TaskList (FR-5)", () => {
  it("shows a header per group with the count for the whole filter", () => {
    const rows = [item({ status: "TODO" }), item({ status: "TODO" }), item({ status: "IN_PROGRESS" })];
    mocks.list.data = { pages: [{ items: rows, groups: [{ value: "TODO", count: 12 }, { value: "IN_PROGRESS", count: 1 }], nextCursor: "x" }] };
    mocks.list.hasNextPage = true;
    const onCreate = vi.fn();
    render(<TaskList query={{ workspaceId: "w1", tab: "all", filters: {}, group: "status", sort: "manual" }} onCreate={onCreate} />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Todo12 tasks", "In progress1 task"]);
    expect(within(screen.getByRole("list", { name: /^Todo/ })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Show more tasks (3 of 13)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New task in In progress" }));
    expect(onCreate).toHaveBeenCalledWith({ status: "IN_PROGRESS" });
    mocks.list.hasNextPage = false;
  });

  it("says how to start when there are no tasks", () => {
    mocks.list.data = { pages: [{ items: [], groups: [], nextCursor: null }] };
    render(<TaskList query={{ workspaceId: "w1", tab: "all", filters: {}, group: "status", sort: "manual" }} onCreate={vi.fn()} />);
    expect(screen.getByText("No tasks yet. Press C to create one, or turn a decision's follow-ups into tasks.")).toBeTruthy();
  });

  it("groups contiguous rows", () => {
    const a = item({ assignee: { id: "u1", label: "Ada", avatarKey: null, member: true } });
    const b = item();
    expect(sectionsOf([a, b], "assignee", [{ value: "u1", count: 1 }, { value: null, count: 4 }]).map((section) => [section.label, section.count])).toEqual([["Ada", 1], ["No one", 4]]);
  });
});

describe("MyTasks (FR-8)", () => {
  it("groups tasks and action items by when they are due, and Done closes or ticks them", () => {
    const overdue = item({ title: "Late thing", dueOn: days(-1) });
    const undated = item({ title: "Someday" });
    mocks.mine.data = { groups: [
      { group: "overdue", items: [{ kind: "task", workspace: { id: "w1", name: "Platform" }, task: overdue }] },
      { group: "week", items: [{ kind: "actionItem", workspace: { id: "w2", name: "Marketing" }, actionItem: { id: "pt1", pageId: "p1", pageTitle: "Launch sync", blockId: "b1", text: "Book the venue", dueOn: days(3) } }] },
      { group: "none", items: [{ kind: "task", workspace: { id: "w1", name: "Platform" }, task: undated }] },
    ] };
    render(<MyTasks />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Overdue · 1", "This week · 1", "No date · 1"]);
    expect(within(screen.getByRole("list", { name: "This week" })).getByText("Action item")).toBeTruthy();
    expect(screen.getAllByText("Marketing").length).toBe(1);
    fireEvent.click(screen.getByRole("checkbox", { name: `Done: ${overdue.key} Late thing` }));
    expect(mocks.update.mock.calls[0]![0]).toEqual({ workspaceId: "w1", taskId: overdue.id, status: "DONE" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Done: Book the venue" }));
    expect(mocks.done.mock.calls[0]![0]).toEqual({ taskId: "pt1", done: true });
  });

  it("says when nothing is assigned", () => {
    mocks.mine.data = { groups: [] };
    render(<MyTasks />);
    expect(screen.getByText("Nothing assigned to you. Enjoy it.")).toBeTruthy();
  });
});

describe("Needs you, the prefix and Cmd-K", () => {
  it("Done in Needs you closes the task", () => {
    render(<TaskNeedActions workspaceId="w1" taskId="t9" title="Ship it" />);
    fireEvent.click(screen.getByRole("button", { name: "Mark task done: Ship it" }));
    expect(mocks.update).toHaveBeenCalledWith({ workspaceId: "w1", taskId: "t9", status: "DONE" });
  });

  it("lets managers change the prefix and checks it first (FR-2)", () => {
    render(<PrefixSetting workspaceId="w1" canManage />);
    const input = screen.getByRole("textbox", { name: "Prefix" });
    expect((input as HTMLInputElement).value).toBe("ACM");
    expect(screen.getByText("OLD")).toBeTruthy();
    fireEvent.change(input, { target: { value: "1x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save prefix" }));
    expect(screen.getByRole("alert").textContent).toBe("Use 2 to 5 letters or digits, starting with a letter.");
    fireEvent.change(input, { target: { value: "plat" } });
    fireEvent.click(screen.getByRole("button", { name: "Save prefix" }));
    expect(mocks.setPrefix.mock.calls[0]![0]).toEqual({ workspaceId: "w1", prefix: "PLAT" });
  });

  it("shows members the prefix without changing it", () => {
    render(<PrefixSetting workspaceId="w1" canManage={false} />);
    expect((screen.getByRole("textbox", { name: "Prefix" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Only admins and the owner can change the prefix.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save prefix" })).toBeNull();
  });

  it("offers New task, the Tasks page and My tasks, and opens a task by its key (FR-13)", () => {
    const items = taskItems({ workspace: { id: "w1", name: "Platform" }, workspaces: [], query: "acm-42" });
    expect(items.map((entry) => [entry.label, entry.href])).toEqual([
      ["Open ACM-42", "/workspace/w1/tasks/ACM-42"],
      ["New task", "/workspace/w1/tasks?new=1"],
      ["Open tasks", "/workspace/w1/tasks"],
      ["My tasks", "/my-tasks"],
    ]);
    expect(taskItems({ workspaces: [], query: "ACM-42" }).map((entry) => entry.label)).toEqual(["My tasks"]);
  });
});
