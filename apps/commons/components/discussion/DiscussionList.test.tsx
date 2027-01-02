import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, within, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const mocks = vi.hoisted(() => ({
  userId: "user-1" as string | null,
  role: "MEMBER" as "MEMBER" | "ADMIN" | "OWNER" | null,
  workspaceError: null as null | { data: { code: string } },
  removeError: null as Error | null,
  remove: vi.fn(),
  updateError: null as Error | null,
  update: vi.fn(),
  save: vi.fn(),
  follow: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.userId ? { id: mocks.userId } : null }) }));
vi.mock("@/hooks/useWorkspace", () => ({
  useWorkspaceDetail: () => ({ data: mocks.workspaceError ? null : { viewerRole: mocks.role }, error: mocks.workspaceError }),
}));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: {} }));
vi.mock("@/hooks/useSaved", async (original) => ({
  ...(await original<typeof import("@/hooks/useSaved")>()),
  useSavedIds: () => ({ data: { discussionIds: [], commentIds: [], decisionIds: [], pageIds: [] } }),
  useSetSaved: () => ({ mutate: mocks.save, isPending: false, error: null }),
}));
vi.mock("@/hooks/useFollow", () => ({ useDiscussionFollow: () => ({ follow: { data: { status: "FOLLOWING" } }, set: { mutate: mocks.follow, isPending: false, error: null } }) }));
// The reminder dialog has its own tests (components/scheduling).
vi.mock("@/components/scheduling/RemindMeItem", () => ({ RemindMeDialog: () => <div role="dialog" aria-label="Remind me" /> }));
vi.mock("@/hooks/useDiscussion", () => ({
  useDiscussionActions: () => ({
    update: { isPending: false, get error() { return mocks.updateError; }, mutateAsync: mocks.update, reset: () => { mocks.updateError = null; } },
    remove: { isPending: false, get error() { return mocks.removeError; }, mutate: mocks.remove },
  }),
}));

import { DiscussionList } from "@/components/discussion/DiscussionList";
import type { useDiscussionList } from "@/hooks/useDiscussion";

const workspaceId = "c000000000000000000000001";
const discussion = {
  id: "c000000000000000000000002",
  workspaceId,
  title: "Keep onboarding decisions together",
  author: { id: "user-2", name: "Maya Chen", username: "maya" },
  createdAt: new Date("2026-10-01T10:00:00.000Z"),
  updatedAt: new Date("2026-10-02T10:00:00.000Z"),
  files: 0,
  replies: 4,
  lastReplyAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  participants: [{ id: "user-3", name: "Sam Adeyemi", username: "sam" }],
  decision: { id: "c000000000000000000000009", status: "DECIDED" },
};

function query(overrides: Record<string, unknown> = {}) {
  return {
    data: { pages: [{ items: [discussion], nextCursor: null }] },
    isLoading: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useDiscussionList>;
}

describe("DiscussionList", () => {
  beforeEach(() => {
    vi.stubGlobal("CSS", { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "\\$&") });
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    mocks.userId = "user-1";
    mocks.role = "MEMBER";
    mocks.workspaceError = null;
    mocks.removeError = null;
    mocks.remove.mockReset();
    mocks.updateError = null;
    mocks.update.mockReset();
  });

  it("shows real row metadata and retains rows after a pagination error", () => {
    const result = query({
      error: new Error("Network unavailable"),
      hasNextPage: true,
      isFetchNextPageError: true,
    });
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={result} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByRole("link", { name: discussion.title })).toBeTruthy();
    const row = screen.getByRole("row", { name: /Keep onboarding/ });
    expect(row.textContent).toContain("Maya Chen");
    expect(row.textContent).toContain("1 October 2026");
    expect(within(row).getByText("Decided").className).toContain("bg-status-decided");
    expect(within(row).getByRole("cell", { name: "4" })).toBeTruthy();
    expect(row.textContent).toContain("Sam Adeyemi");
    expect(row.textContent).toContain("2 hours ago");
    expect(screen.getByText("Could not load more discussions")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(result.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("hides cached rows when workspace access is denied", () => {
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} accessDenied /></ChakraProvider>);

    expect(screen.getByText("Discussion access restricted")).toBeTruthy();
    expect(screen.queryByText(discussion.title)).toBeNull();
  });

  it("opens the composer from the empty state", () => {
    const onCreate = vi.fn();
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query({ data: { pages: [{ items: [], nextCursor: null }] } })} onCreate={onCreate} /></ChakraProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Start the first discussion" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("shows a neutral identity when the author has no display name", () => {
    const unnamed = { ...discussion, author: { ...discussion.author, name: null, username: "" } };
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query({ data: { pages: [{ items: [unnamed], nextCursor: null }] } })} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByText("Workspace member")).toBeTruthy();
    expect(screen.queryByText("WM")).toBeNull();
  });

  it("shows a real username when no display name has been set", () => {
    const unnamed = { ...discussion, author: { ...discussion.author, name: null } };
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query({ data: { pages: [{ items: [unnamed], nextCursor: null }] } })} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByText("maya")).toBeTruthy();
    expect(screen.getByText("MA")).toBeTruthy();
    expect(screen.queryByText("Workspace member")).toBeNull();
  });

  it("shows a neutral identity when an author record is unavailable", () => {
    const unavailable = { ...discussion, author: null };
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query({ data: { pages: [{ items: [unavailable], nextCursor: null }] } })} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByText("Unavailable account")).toBeTruthy();
  });

  it("offers every member what the discussion itself does, and keeps changes to its stewards", async () => {
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    const names = within(await openRowMenu(discussion.title)).getAllByRole("menuitem").map((item) => item.textContent?.trim());
    expect(names).toEqual(["Open", "View details", "Copy link", "Save for later", "Notifications", "Remind me"]);
  });

  it("saves and mutes a discussion, each from its own dialog", async () => {
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    await chooseRowAction(discussion.title, "Save for later");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Save for later?" })).getByRole("button", { name: "Save" }));
    expect(mocks.save).toHaveBeenCalledWith({ workspaceId, discussionId: discussion.id, saved: true }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await chooseRowAction(discussion.title, "Notifications");
    fireEvent.click(screen.getByRole("radio", { name: /^Mute/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.follow).toHaveBeenCalledWith({ workspaceId, discussionId: discussion.id, status: "MUTED" }, expect.anything());
  });

  it.each([
    ["owner", "user-3", "OWNER"],
    ["admin", "user-4", "ADMIN"],
  ] as const)("shows discussion actions to a workspace %s", async (_label, userId, role) => {
    const user = userEvent.setup();
    mocks.userId = userId;
    mocks.role = role;
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    await user.click(screen.getByRole("button", { name: `Actions for ${discussion.title}` }));
    expect(await screen.findByRole("menuitem", { name: "Edit title" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Delete discussion" })).toBeTruthy();
  });

  it("shows admin controls even when the workspace switcher has not loaded that workspace", () => {
    mocks.userId = "user-4";
    mocks.role = "ADMIN";
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByRole("button", { name: `Actions for ${discussion.title}` })).toBeTruthy();
  });

  it("does not assume an unknown membership grants management access", async () => {
    mocks.role = null;
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    expect(within(await openRowMenu(discussion.title)).queryByRole("menuitem", { name: "Delete discussion" })).toBeNull();
  });

  it("hides cached discussions and actions when workspace access is revoked", () => {
    mocks.workspaceError = { data: { code: "FORBIDDEN" } };
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByText("Discussion access restricted")).toBeTruthy();
    expect(screen.queryByText(discussion.title)).toBeNull();
  });

  it("shows no actions when the discussion list is unavailable", () => {
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query({ data: null, error: new Error("Unavailable") })} onCreate={vi.fn()} /></ChakraProvider>);

    expect(screen.getByText("Could not load discussions")).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Actions for ${discussion.title}` })).toBeNull();
  });

  it("asks in a dialog before deleting", async () => {
    mocks.userId = discussion.author.id;
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    await chooseRowAction(discussion.title, "Delete discussion");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this discussion?" })).getByRole("button", { name: "Cancel" }));
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await chooseRowAction(discussion.title, "Delete discussion");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete discussion" }));
    expect(mocks.remove).toHaveBeenCalledWith({ discussionId: discussion.id }, expect.anything());
  });

  it("edits the title in a dialog and refuses an empty one", async () => {
    mocks.userId = discussion.author.id;
    mocks.update.mockResolvedValue({});
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    await chooseRowAction(discussion.title, "Edit title");
    const field = within(screen.getByRole("dialog", { name: "Edit title" })).getByRole("textbox", { name: "Title" });
    expect(field).toHaveProperty("value", discussion.title);
    fireEvent.change(field, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(screen.getByRole("alert").textContent).toBe("Please add a clear title within the allowed length.");
    fireEvent.change(field, { target: { value: "Keep onboarding together" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(mocks.update).toHaveBeenCalledWith({ discussionId: discussion.id, title: "Keep onboarding together" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens and closes the author menu with the keyboard", async () => {
    const user = userEvent.setup();
    mocks.userId = discussion.author.id;
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    const trigger = screen.getByRole("button", { name: `Actions for ${discussion.title}` });
    trigger.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    // The menu handles Escape only once it has taken focus; on fast machines a key sent earlier is lost.
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).not.toBe("true"));
  });

  it("says in the dialog when a deletion is refused, and closes it once the role is gone", async () => {
    mocks.userId = "user-4";
    mocks.role = "ADMIN";
    mocks.removeError = new Error("Your permission to delete this discussion changed.");
    const view = () => <ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>;
    const { rerender } = render(view());

    await chooseRowAction(discussion.title, "Delete discussion");
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("This discussion could not be deleted. Please try again.");

    mocks.role = "MEMBER";
    rerender(view());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the words when a new title is refused", async () => {
    mocks.userId = "user-4";
    mocks.role = "ADMIN";
    mocks.updateError = Object.assign(new Error("You can no longer edit this discussion."), { data: { code: "FORBIDDEN" } });
    mocks.update.mockRejectedValue(mocks.updateError);
    render(<ChakraProvider value={uiSystem}><DiscussionList workspaceId={workspaceId} query={query()} onCreate={vi.fn()} /></ChakraProvider>);

    await chooseRowAction(discussion.title, "Edit title");
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect((await screen.findByRole("alert")).textContent).toBe("Your workspace access changed. Refresh before trying again.");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", discussion.title);
  });
});
