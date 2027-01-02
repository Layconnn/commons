import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { GitHubLinkView } from "@repo/validators/github";

const mocks = vi.hoisted(() => ({
  links: [] as unknown[] | undefined,
  linksError: null as unknown,
  configured: true,
  add: vi.fn(), remove: vi.fn(), refresh: vi.fn(),
  addError: null as unknown,
}));

vi.mock("@/hooks/useGitHub", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useGitHub")>("@/hooks/useGitHub");
  return {
    githubError: actual.githubError,
    useGitHubLinks: () => ({ data: mocks.links, error: mocks.linksError, isLoading: false, isFetching: false, refetch: vi.fn() }),
    useGitHubStatus: () => ({ data: { configured: mocks.configured, connections: [], canManage: false } }),
    useGitHubLinkActions: () => ({
      add: { mutate: mocks.add, isPending: false, error: mocks.addError, reset: vi.fn() },
      remove: { mutate: mocks.remove, isPending: false, error: null, reset: vi.fn() },
      refreshLink: { mutate: mocks.refresh, isPending: false, error: null, reset: vi.fn() },
    }),
  };
});

import { ChakraProvider } from "@chakra-ui/react";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { GitHubLinks } from "./GitHubLinks";
import { linkLabel } from "./linkLabel";

const wrap = (node: React.ReactNode) => render(<ChakraProvider value={uiSystem}>{node}</ChakraProvider>);

const ws = "c000000000000000000000001", taskId = "c000000000000000000000002";
const link = (overrides: Partial<GitHubLinkView>): GitHubLinkView => ({
  id: "l1", kind: "PULL_REQUEST", origin: "WEBHOOK", repoFullName: "acme/web", number: 118, sha: null, url: "https://github.com/acme/web/pull/118",
  title: "COM-42 Add the search index", state: "OPEN", reviewRequested: false, closing: false, branch: "com-42-search",
  author: { login: "ada-gh", member: null }, mergedAt: null, closedAt: null, updatedAt: new Date(), viewer: { canRemove: false, canRefresh: false }, ...overrides,
});

describe("GitHubLinks (work FRD, F3.3, F13, FR-52 to FR-54)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.links = []; mocks.linksError = null; mocks.configured = true; mocks.addError = null;
    mocks.add.mockReset(); mocks.remove.mockReset(); mocks.refresh.mockReset();
  });
  afterEach(() => cleanup());

  it("shows each link with its state in words, the author and whether it closes the task", () => {
    mocks.links = [
      link({ id: "a", state: "OPEN", reviewRequested: true, closing: true, author: { login: "ada-gh", member: { id: "u1", label: "Ada Lovelace", avatarKey: null, member: true } } }),
      link({ id: "b", kind: "ISSUE", number: 7, title: null, state: "CLOSED", url: "https://github.com/acme/web/issues/7" }),
      link({ id: "c", kind: "COMMIT", number: null, sha: "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d", title: "Fix COM-42", state: "UNKNOWN", origin: "MANUAL", author: { login: null, member: null } }),
    ];
    wrap(<GitHubLinks workspaceId={ws} target={{ taskId }} />);
    expect(screen.getByRole("heading", { name: "GitHub · 3" })).toBeTruthy();
    const items = within(screen.getByRole("table", { name: "GitHub links" })).getAllByRole("row").slice(1);
    expect(items[0]!.textContent).toContain("In review");
    expect(items[0]!.textContent).toContain("Closes this task");
    expect(items[0]!.textContent).toContain("Ada Lovelace");
    expect(items[0]!.textContent).toContain("Linked by GitHub");
    // A link without a title reads as owner/repo#number.
    expect(within(items[1]!).getByRole("link", { name: /^Issue:/ }).textContent).toContain("acme/web#7");
    expect(items[1]!.textContent).toContain("Closed");
    // Commits show their short SHA rather than a state.
    expect(items[2]!.textContent).toContain("acme/web@1a2b3c4");
    expect(items[2]!.textContent).not.toContain("Unknown");
    expect(items[2]!.textContent).toContain("Added by hand");
    expect(within(items[0]!).getByRole("link", { name: /^Pull request:/ }).getAttribute("target")).toBe("_blank");
  });

  it("offers Remove only for manual links and Refresh where the App can read the repository", async () => {
    mocks.links = [link({ id: "a" }), link({ id: "b", number: 9, origin: "MANUAL", title: "Manual one", viewer: { canRemove: true, canRefresh: true } })];
    wrap(<GitHubLinks workspaceId={ws} target={{ taskId }} />);
    expect(within(await openRowMenu("COM-42 Add the search index")).getAllByRole("menuitem").map((entry) => entry.textContent?.trim())).toEqual(["Open on GitHub", "View details", "Copy link"]);
    cleanup();
    wrap(<GitHubLinks workspaceId={ws} target={{ taskId }} />);
    await chooseRowAction("Manual one", "Remove link");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove this link?" })).getByRole("button", { name: "Remove link" }));
    expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: ws, linkId: "b" }, expect.any(Object));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await chooseRowAction("Manual one", "Refresh");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Refresh from GitHub?" })).getByRole("button", { name: "Refresh" }));
    expect(mocks.refresh).toHaveBeenCalledWith({ workspaceId: ws, linkId: "b" }, expect.any(Object));
  });

  it("adds a pasted link after checking it looks like a GitHub item", () => {
    wrap(<GitHubLinks workspaceId={ws} target={{ taskId }} />);
    expect(screen.getByText(/No pull requests, issues or commits yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    const field = screen.getByRole("textbox", { name: "Pull request, issue or commit link" });
    fireEvent.change(field, { target: { value: "https://gitlab.com/acme/web/-/merge_requests/1" } });
    fireEvent.click(within(field.closest("form")!).getByRole("button", { name: "Add link" }));
    expect(document.querySelector("p[role=alert]")?.textContent).toBe("Paste a GitHub pull request, issue or commit link.");
    expect(mocks.add).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " https://github.com/acme/web/pull/118 " } });
    fireEvent.submit(field.closest("form")!);
    expect(mocks.add).toHaveBeenCalledWith({ workspaceId: ws, taskId, url: "https://github.com/acme/web/pull/118" }, expect.any(Object));
  });

  it("explains a duplicate in plain words and says when GitHub is not set up", () => {
    mocks.configured = false;
    mocks.addError = { data: { code: "CONFLICT" }, message: "This link is already here." };
    wrap(<GitHubLinks workspaceId={ws} target={{ decisionId: taskId }} />);
    expect(screen.getByText("GitHub isn't set up on this server yet. You can still paste GitHub links into tasks and decisions.")).toBeTruthy();
    expect(screen.getByText(/link to this decision yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(document.querySelector("p[role=alert]")?.textContent).toBe("This link is already here.");
  });

  it("stays out of the way until the feature or the item is available", () => {
    mocks.links = undefined;
    mocks.linksError = { data: { code: "SERVICE_UNAVAILABLE" } };
    const { container } = wrap(<GitHubLinks workspaceId={ws} target={{ taskId }} />);
    expect(container.textContent).toBe("");
  });

  it("labels links by title, else by reference", () => {
    expect(linkLabel({ title: "Add search", repoFullName: "acme/web", number: 1, sha: null })).toBe("Add search");
    expect(linkLabel({ title: null, repoFullName: "acme/web", number: null, sha: "abcdef0123" })).toBe("acme/web@abcdef0");
  });
});
