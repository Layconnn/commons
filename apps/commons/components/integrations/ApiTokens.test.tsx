import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, openRowMenu, renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiTokenView } from "@repo/validators/enterprise";

const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { message: string; data: { code: string } }, variables: undefined as undefined | { tokenId: string } });
const mocks = vi.hoisted(() => ({
  mine: { data: [] as unknown[] | undefined, isLoading: false, isFetching: false, error: null, refetch: vi.fn() },
  workspace: { data: { workspaceTokens: [] as unknown[], personalTokens: [] as unknown[] }, isLoading: false, isFetching: false, error: null, refetch: vi.fn() },
  create: null as unknown, revoke: null as unknown, auditLog: true,
}));

vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceSwitcherList: () => ({ isLoading: false, hasNextPage: false, data: { pages: [{ items: [
  { workspaceId: "w1", name: "Platform", role: "OWNER", guest: false }, { workspaceId: "w2", name: "Marketing", role: "MEMBER", guest: false }, { workspaceId: "w3", name: "Client work", role: "GUEST", guest: true },
] }] } }) }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => mocks.auditLog }) }));
vi.mock("@/hooks/useApiTokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useApiTokens")>()),
  useMyApiTokens: () => ({ list: mocks.mine, create: mocks.create, revoke: mocks.revoke }),
  useWorkspaceApiTokens: () => ({ list: mocks.workspace, create: mocks.create, revoke: mocks.revoke }),
}));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: {} }));

import { ApiTokens } from "@/components/settings/ApiTokens";
import { TokenReveal } from "./TokenReveal";
import { WorkspaceApi } from "./WorkspaceApi";

const DAY = 86_400_000;
const token = (overrides: Partial<ApiTokenView> = {}): ApiTokenView => ({
  id: "t1", kind: "PERSONAL", name: "Weekly report", prefix: "cmns_pat_t1…", lastFour: "wxyz", scopes: ["read", "decisions:write"],
  workspaces: [{ id: "w1", name: "Platform" }], owner: null, createdAt: new Date(Date.now() - 3 * DAY), lastUsedAt: null, expiresAt: new Date(Date.now() + 30 * DAY), revokedAt: null, ...overrides,
});

let create: ReturnType<typeof mutation>;
let revoke: ReturnType<typeof mutation>;

describe("API tokens", () => {
  beforeEach(() => {
    create = mutation(); revoke = mutation();
    mocks.create = create; mocks.revoke = revoke; mocks.auditLog = true;
    mocks.mine.data = []; mocks.workspace.data = { workspaceTokens: [], personalTokens: [] };
  });
  afterEach(cleanup);

  it("says what tokens are for when there are none", () => {
    render(<ApiTokens />);
    expect(screen.getByText("No tokens yet.")).toBeTruthy();
    expect(screen.getByText("Tokens let scripts and tools use Commons as you.")).toBeTruthy();
  });

  it("creates a token from its name, workspaces, scopes and expiry, and shows it once", () => {
    create.mutate.mockImplementation((_input, options) => options.onSuccess({ token: token(), secret: "cmns_pat_t1_secretwxyz" }));
    render(<ApiTokens />);
    fireEvent.click(screen.getByRole("button", { name: "New token" }));
    const dialog = screen.getByRole("dialog", { name: "New token" });
    // A guest's workspace can't be chosen.
    expect(within(dialog).queryByRole("checkbox", { name: "Client work" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(create.mutate).not.toHaveBeenCalled();
    expect(within(dialog).getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Give the token a name.", "Choose at least one workspace."]);

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "  Weekly report " } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Marketing" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /decisions:write/ }));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Expires after" }), { target: { value: "365" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({ name: "Weekly report", scopes: ["read", "decisions:write"], expiresInDays: 365, workspaceIds: ["w2"] });

    const reveal = screen.getByRole("dialog", { name: "Your new token" });
    expect((within(reveal).getByRole("textbox", { name: "Token" }) as HTMLInputElement).value).toBe("cmns_pat_t1_secretwxyz");
    expect(within(reveal).getByText("You won’t see this again.")).toBeTruthy();
    expect(document.activeElement).toBe(within(reveal).getByRole("button", { name: "Copy" }));
    fireEvent.click(within(reveal).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByDisplayValue("cmns_pat_t1_secretwxyz")).toBeNull();
  });

  it("offers all workspaces at once", () => {
    render(<ApiTokens />);
    fireEvent.click(screen.getByRole("button", { name: "New token" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Everywhere" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /All your workspaces/ }));
    expect(screen.queryByRole("checkbox", { name: "Marketing" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(create.mutate.mock.calls[0]![0].workspaceIds).toBe("all");
  });

  it("lists a token without its secret and asks before revoking it", async () => {
    mocks.mine.data = [token({ lastUsedAt: new Date(), blockedIn: ["Marketing"] }), token({ id: "t2", name: "Old one", workspaces: "all", expiresAt: new Date(Date.now() - DAY) })];
    render(<ApiTokens />);
    const [, first, second] = within(screen.getByRole("table", { name: "Your API tokens" })).getAllByRole("row");
    for (const text of ["Propose decisions", "Platform", "just now"]) expect(first!.textContent).toContain(text);
    for (const text of ["Expired", "All workspaces", "Never used"]) expect(second!.textContent).toContain(text);
    fireEvent.click(screen.getByRole("button", { name: "View details: Weekly report" }));
    const details = screen.getByRole("dialog", { name: "Weekly report" });
    for (const text of ["cmns_pat_t1…wxyz", "Revoked by an admin in Marketing."]) expect(details.textContent).toContain(text);
    fireEvent.click(within(details).getByRole("button", { name: "Close" }));
    await chooseRowAction("Weekly report", "Revoke token");
    const dialog = await screen.findByRole("dialog", { name: "Revoke Weekly report?" });
    expect(revoke.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke token" }));
    expect(revoke.mutate.mock.calls[0]![0]).toEqual({ tokenId: "t1" });
  });

  it("shows the server's reason when a limit is reached", () => {
    create.error = { message: "You can have up to 20 active tokens. Revoke one first.", data: { code: "PRECONDITION_FAILED" } };
    render(<ApiTokens />);
    fireEvent.click(screen.getByRole("button", { name: "New token" }));
    expect(screen.getByRole("alert").textContent).toBe("You can have up to 20 active tokens. Revoke one first.");
  });
});

describe("the workspace's API page", () => {
  beforeEach(() => {
    create = mutation(); revoke = mutation();
    mocks.create = create; mocks.revoke = revoke; mocks.auditLog = true;
    mocks.workspace.data = {
      workspaceTokens: [token({ id: "w-token", kind: "WORKSPACE", name: "Dashboard", prefix: "cmns_ws_w…", owner: { id: "u1", label: "Amy Admin" } })],
      personalTokens: [token({ owner: { id: "u2", label: "Ada" } }), token({ id: "t3", name: "Stopped", owner: { id: "u2", label: "Ada" }, blockedHere: true })],
    };
  });
  afterEach(cleanup);

  it("lists workspace tokens apart from members' tokens, and revokes one here", async () => {
    render(<WorkspaceApi workspaceId="w1" />);
    expect(within(screen.getByRole("table", { name: "Workspace tokens" })).getByText("Dashboard")).toBeTruthy();
    const members = screen.getByRole("table", { name: "Members' personal tokens" });
    expect(within(members).getByText("Revoked here")).toBeTruthy();
    const stopped = await openRowMenu("Stopped");
    expect(within(stopped).queryByRole("menuitem", { name: "Revoke token" })).toBeNull();
    fireEvent.keyDown(stopped, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await chooseRowAction("Weekly report", "Revoke token");
    const dialog = await screen.findByRole("dialog", { name: "Revoke Weekly report?" });
    expect(within(dialog).getByText(/stops working in this workspace at once/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke token" }));
    expect(revoke.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", tokenId: "t1" });
  });

  it("gives the audit log scope only to someone who can open the audit log", () => {
    mocks.auditLog = false;
    render(<WorkspaceApi workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "New workspace token" }));
    expect((screen.getByRole("checkbox", { name: /audit:read/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("You need access to the audit log to give this.")).toBeTruthy();
    // No write scopes and no choice of workspaces.
    expect(screen.queryByRole("checkbox", { name: /write/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Workspaces" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Reader" } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", name: "Reader", scopes: ["read"], expiresInDays: 90 });
  });
});

describe("TokenReveal", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("copies the secret, and says what to do when it can't", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("blocked"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const onDone = vi.fn();
    render(<TokenReveal label="Signing secret" secret="whsec_1" onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copied."));
    expect(writeText).toHaveBeenCalledWith("whsec_1");
    fireEvent.click(screen.getByRole("button", { name: "Copied" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Could not copy."));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalled();
  });
});
