import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { GitHubConnectionResult, GitHubConnectionView } from "@repo/validators/github";

const mocks = vi.hoisted(() => ({
  data: null as unknown,
  params: new URLSearchParams(),
  connectUrl: vi.fn(), setOptions: vi.fn(), disconnect: vi.fn(),
}));

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.params }));
// The automations row's pull request templates offer has its own tests (components/work/automations).
vi.mock("@/components/work/automations/GitHubTemplatesOffer", () => ({ GitHubTemplatesOffer: () => null }));
vi.mock("@/hooks/useGitHub", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useGitHub")>("@/hooks/useGitHub");
  return {
    githubError: actual.githubError,
    useGitHubConnection: () => ({ data: mocks.data, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }),
    useGitHubConnectionActions: () => ({
      connectUrl: { mutate: mocks.connectUrl, isPending: false, error: null },
      setOptions: { mutate: mocks.setOptions, isPending: false, error: null },
      disconnect: { mutate: mocks.disconnect, isPending: false, error: null },
    }),
  };
});

import { GitHubSettings, pickChoices } from "./GitHubSettings";

const ws = "c000000000000000000000001";
const connection = (overrides: Partial<GitHubConnectionView> = {}): GitHubConnectionView => ({
  id: "conn1", accountLogin: "acme", accountType: "Organization", suspended: false, whyComments: false, connectedBy: "Olu Owner",
  createdAt: new Date("2027-01-02T10:00:00Z"),
  repositories: [
    { id: "r1", repoId: "1", fullName: "acme/web", isPrivate: true, canWriteContents: true },
    { id: "r2", repoId: "2", fullName: "acme/api", isPrivate: false, canWriteContents: false },
    { id: "r3", repoId: "3", fullName: "acme/docs", isPrivate: false, canWriteContents: false },
  ],
  manageUrl: "https://github.com/organizations/acme/settings/installations/42",
  adr: { repoId: null, path: "docs/adr", pullUrl: null, publishedAt: null },
  ...overrides,
});
const result = (overrides: Partial<GitHubConnectionResult> = {}): GitHubConnectionResult => ({ configured: true, canManage: true, connections: [], ...overrides });

describe("GitHubSettings (work FRD, F12, FR-47 to FR-49)", () => {
  beforeEach(() => {
    mocks.data = result();
    mocks.params = new URLSearchParams();
    mocks.connectUrl.mockReset(); mocks.setOptions.mockReset(); mocks.disconnect.mockReset();
  });
  afterEach(() => cleanup());

  it("says GitHub isn't set up and offers no Connect when the server has no App (FR-47)", () => {
    mocks.data = result({ configured: false });
    render(<GitHubSettings workspaceId={ws} />);
    expect(screen.getByText("GitHub isn't set up on this server yet. You can still paste GitHub links into tasks and decisions.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  });

  it("lets a manager start connecting; members are told who can", () => {
    render(<GitHubSettings workspaceId={ws} />);
    fireEvent.click(screen.getByRole("button", { name: "Connect GitHub" }));
    expect(mocks.connectUrl).toHaveBeenCalledWith({ workspaceId: ws }, expect.any(Object));
    cleanup();
    mocks.data = result({ canManage: false });
    render(<GitHubSettings workspaceId={ws} />);
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
    expect(screen.getByText(/Only admins and the owner can connect GitHub/)).toBeTruthy();
  });

  it("shows a connection's repositories, the comment setting and Disconnect with a confirmation (FR-49)", () => {
    mocks.data = result({ connections: [connection()] });
    mocks.params = new URLSearchParams({ connected: "conn1" });
    render(<GitHubSettings workspaceId={ws} />);
    expect(screen.getByRole("status").textContent).toBe("Connected to acme: 3 repositories.");
    const card = screen.getByRole("article", { name: /acme/ });
    expect(within(card).getByRole("list", { name: "Repositories of acme" }).textContent).toContain("acme/web");
    expect(within(card).getByText(/connected by Olu Owner/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Manage on GitHub/ }).getAttribute("href")).toContain("/installations/42");
    fireEvent.click(within(card).getByRole("checkbox", { name: /Why is this here/ }));
    expect(mocks.setOptions).toHaveBeenCalledWith({ workspaceId: ws, connectionId: "conn1", whyComments: true });
    fireEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(mocks.disconnect).toHaveBeenCalledWith({ workspaceId: ws, connectionId: "conn1" }, expect.any(Object));
  });

  it("shows members the connection read-only, and a suspended installation", () => {
    mocks.data = result({ canManage: false, connections: [connection({ suspended: true })] });
    render(<GitHubSettings workspaceId={ws} />);
    expect(screen.getByText("Suspended on GitHub")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /Why is this here/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  });

  it("words a failed connection, a taken prefix and offers installations to choose from", () => {
    mocks.params = new URLSearchParams({ error: "confirm" });
    render(<GitHubSettings workspaceId={ws} />);
    expect(document.querySelector("p[role=alert]")?.textContent).toBe("We couldn't confirm that installation. Try again from Commons.");
    cleanup();
    mocks.params = new URLSearchParams({ error: "prefix", prefix: "COM" });
    render(<GitHubSettings workspaceId={ws} />);
    expect(document.querySelector("p[role=alert]")?.textContent).toBe("Another workspace connected to this GitHub account uses COM. Choose another prefix.");
    cleanup();
    const payload = btoa(JSON.stringify({ w: ws, u: "u", exp: 1, c: [{ i: 7, l: "acme", t: "Organization" }, { i: 9, l: "ada", t: "User" }] })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const ticket = `${payload}.signature`;
    expect(pickChoices(ticket).map((choice) => choice.l)).toEqual(["acme", "ada"]);
    mocks.params = new URLSearchParams({ choose: ticket });
    render(<GitHubSettings workspaceId={ws} />);
    const choice = screen.getByRole("link", { name: /acme/ });
    expect(choice.getAttribute("href")).toBe(`/api/github/setup?hop=1&ticket=${encodeURIComponent(ticket)}&pick=7`);
    expect(pickChoices("not a ticket")).toEqual([]);
  });
});
