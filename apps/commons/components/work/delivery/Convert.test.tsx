import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

// Action items, messages and comments to tasks (work FRD, F7; FR-26, FR-28).

const mocks = vi.hoisted(() => ({
  convert: vi.fn(),
  taskForm: vi.fn(),
  decisions: [] as { id: string; question: string; status: string }[],
}));

vi.mock("./useDelivery", () => ({
  useDeliveryActions: () => ({ convertActionItems: { mutate: mocks.convert, isPending: false, error: null } }),
  deliveryError: (error: unknown, fallback: string) => (error ? fallback : null),
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform" } }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: { discussion: { context: { useQuery: () => ({ data: { decisions: mocks.decisions }, isLoading: false }) } } },
}));
vi.mock("@/components/work/tasks/TaskForm", () => ({ TaskForm: (props: { open: boolean; defaults?: unknown }) => { if (!props.open) return null; mocks.taskForm(props.defaults); return <div role="dialog" aria-label="New task" />; } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { ConvertToTask } from "./ConvertToTask";
import { CreateTaskAction, taskTitleFrom } from "./CreateTaskAction";

const W = "cworkspace00000000000001";
const P = "cpage0000000000000000001";

afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.decisions = []; });

describe("ConvertToTask", () => {
  it("shows a converted item's key, linking to its task", () => {
    render(<ConvertToTask workspaceId={W} pageId={P} blockId="t1" task={{ id: "ctask1", key: "COM-51" }} />);
    const link = screen.getByRole("link", { name: "Task COM-51" });
    expect(link.getAttribute("href")).toBe(`/workspace/${W}/tasks/COM-51`);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("converts one item at once, and says which task it made", () => {
    mocks.convert.mockImplementation((_input, options) => options.onSuccess({ tasks: [{ blockId: "t1", taskId: "ctask1", key: "COM-52", created: true }], skipped: [] }));
    render(<ConvertToTask workspaceId={W} pageId={P} blockId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "Convert to task" }));
    expect(mocks.convert.mock.calls[0]![0]).toEqual({ workspaceId: W, pageId: P, blockIds: ["t1"], all: false });
    expect(screen.getByRole("status").textContent).toBe("COM-52 created.");
  });

  it("warns before converting from a private page, and converts all on the page", () => {
    render(<ConvertToTask workspaceId={W} pageId={P} all privatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Convert all to tasks" }));
    const dialog = screen.getByRole("dialog", { name: "Convert all to tasks?" });
    expect(within(dialog).getByText("This task will be visible to everyone in Platform.")).toBeTruthy();
    expect(mocks.convert).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Convert all" }));
    expect(mocks.convert.mock.calls[0]![0]).toEqual({ workspaceId: W, pageId: P, all: true });
  });
});

describe("CreateTaskAction", () => {
  it("makes a title from the first 200 characters without Markdown", () => {
    expect(taskTitleFrom("We should **add a GIN index** before [launch](https://x.test)")).toBe("We should add a GIN index before launch");
    expect(taskTitleFrom("word ".repeat(80)).length).toBeLessThanOrEqual(200);
  });

  it("opens the task form with the text, the source and the discussion's only decision", () => {
    mocks.decisions = [{ id: "cdecision1", question: "Use Postgres?", status: "DECIDED" }, { id: "cold", question: "Use MySQL?", status: "SUPERSEDED" }];
    render(<CreateTaskAction workspaceId={W} source={{ kind: "COMMENT", id: "ccomment1" }} text="Add the **index**" variant="button" discussionId="cdiscussion1" />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    expect(screen.getByRole("dialog", { name: "New task" })).toBeTruthy();
    expect(mocks.taskForm).toHaveBeenLastCalledWith({ title: "Add the index", source: { kind: "COMMENT", id: "ccomment1" }, decisionId: "cdecision1" });
  });

  it("leaves the decision empty from a message", () => {
    render(<CreateTaskAction workspaceId={W} source={{ kind: "MESSAGE", id: "cmessage1" }} text="Ship the docs" variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    expect(mocks.taskForm).toHaveBeenLastCalledWith({ title: "Ship the docs", source: { kind: "MESSAGE", id: "cmessage1" } });
  });
});
