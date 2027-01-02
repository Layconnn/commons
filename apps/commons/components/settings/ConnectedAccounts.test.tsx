import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderUi as render } from "@/components/ui/rowMenu.testing";

const mocks = vi.hoisted(() => ({
  configured: ["google", "github"] as string[],
  list: { hasPassword: true, confirmed: false, connections: [] as Array<{ provider: string; email: string; connectedAt: Date }> },
  disconnect: vi.fn(),
  start: vi.fn(),
  assign: vi.fn(),
  user: { hasPassword: true } as { hasPassword: boolean },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ security: { connections: { invalidate: vi.fn() }, log: { invalidate: vi.fn() } }, auth: { me: { invalidate: vi.fn() } } }),
    auth: {
      providers: { useQuery: () => ({ data: mocks.configured }) },
      providerStart: { useMutation: () => ({ mutateAsync: mocks.start }) },
    },
    security: {
      connections: { useQuery: () => ({ data: mocks.list }) },
      disconnectProvider: { useMutation: () => ({ mutate: mocks.disconnect, isPending: false }) },
    },
  },
}));

import { ConnectedAccounts } from "./ConnectedAccounts";
import { ConfirmItsYou, useConfirmation } from "./ConfirmItsYou";
import { eventTitle } from "./SecuritySettings";

const at = new Date("2026-12-08T10:00:00Z");

// Google and GitHub sign-in FRD: F4, F5, F7, FR-13 to FR-18, FR-23.
describe("Connected accounts", () => {
  beforeEach(() => {
    mocks.configured = ["google", "github"];
    mocks.list = { hasPassword: true, confirmed: false, connections: [{ provider: "github", email: "maya@example.com", connectedAt: at }] };
    mocks.disconnect.mockReset();
    mocks.start.mockReset().mockResolvedValue({ url: "http://stand-in/google/authorize" });
    mocks.assign.mockReset();
    vi.stubGlobal("location", { ...window.location, search: "", pathname: "/settings/security", assign: mocks.assign });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("lists each provider as connected with its email and date, or not (FR-13)", () => {
    render(<ConnectedAccounts />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("Google");
    expect(rows[0]!.textContent).toContain("Not connected");
    expect(rows[1]!.textContent).toContain("Connectedmaya@example.com");
    expect(screen.getByRole("button", { name: "Connect: Google" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect: GitHub" })).toBeTruthy();
  });

  it("Connect goes to the provider to connect (FR-14)", async () => {
    render(<ConnectedAccounts />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Connect: Google" })); });
    expect(mocks.start).toHaveBeenCalledWith({ provider: "google", intent: "connect" });
    expect(mocks.assign).toHaveBeenCalledWith("http://stand-in/google/authorize");
  });

  it("Disconnect asks first, then disconnects (FR-16)", () => {
    render(<ConnectedAccounts />);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect: GitHub" }));
    const dialog = screen.getByRole("dialog", { name: "Disconnect GitHub?" });
    expect(dialog.textContent).toContain("You won’t be able to sign in with it");
    expect(mocks.disconnect).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect GitHub" }));
    expect(mocks.disconnect).toHaveBeenCalledWith({ provider: "github" }, expect.anything());
  });

  it("the last way in is disabled with the reason (FR-15)", () => {
    mocks.list = { ...mocks.list, hasPassword: false };
    render(<ConnectedAccounts />);
    const button = screen.getByRole("button", { name: "Disconnect: GitHub" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("GitHub is the only way you sign in. Add a password or connect another account first.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a password" }).getAttribute("href")).toBe("/settings/account/password");
  });

  it("says what the provider's return did", () => {
    vi.stubGlobal("location", { ...window.location, search: "?connected=google", assign: mocks.assign });
    render(<ConnectedAccounts />);
    expect(screen.getByRole("status").textContent).toBe("Google is now connected. Next time you can continue with Google.");
    cleanup();
    vi.stubGlobal("location", { ...window.location, search: "?error=taken&provider=github", assign: mocks.assign });
    render(<ConnectedAccounts />);
    expect(screen.getByRole("alert").textContent).toBe("That GitHub account is already connected to another Commons account.");
  });

  it("shows nothing for a provider not set up here and not connected", () => {
    mocks.configured = [];
    mocks.list = { ...mocks.list, connections: [] };
    const { container } = render(<ConnectedAccounts />);
    expect(container.innerHTML).toBe("");
  });
});

describe("Confirm it's you (F7, FR-18)", () => {
  beforeEach(() => {
    mocks.list = { hasPassword: false, confirmed: false, connections: [{ provider: "google", email: "maya@example.com", connectedAt: at }] };
    mocks.start.mockReset().mockResolvedValue({ url: "http://stand-in/google/authorize" });
    vi.stubGlobal("location", { ...window.location, search: "", pathname: "/settings/account/email", assign: mocks.assign });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("offers each connected provider and comes back to this page", async () => {
    render(<ConfirmItsYou action="change your email" />);
    expect(screen.getByText(/before you change your email/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm with Google" })); });
    expect(mocks.start).toHaveBeenCalledWith({ provider: "google", intent: "reauth", next: "/settings/account/email" });
  });

  it("once confirmed, says so for 10 minutes", () => {
    mocks.list = { ...mocks.list, confirmed: true };
    render(<ConfirmItsYou action="change your email" />);
    expect(screen.getByRole("status").textContent).toBe("You confirmed it’s you. You can change your email for the next 10 minutes.");
  });

  it("a form is ready with the password, or, without one, once confirmed", () => {
    let result: ReturnType<typeof useConfirmation> | undefined;
    function Probe({ password }: { password: string }) { result = useConfirmation(password); return null; }
    mocks.user = { hasPassword: true };
    render(<Probe password="secret" />);
    expect(result).toEqual({ hasPassword: true, confirmed: false, ready: true, password: "secret" });
    cleanup();
    mocks.user = { hasPassword: false };
    render(<Probe password="" />);
    expect(result).toEqual({ hasPassword: false, confirmed: false, ready: false, password: undefined });
    cleanup();
    mocks.list = { ...mocks.list, confirmed: true };
    render(<Probe password="" />);
    expect(result!.ready).toBe(true);
    mocks.user = { hasPassword: true };
  });
});

describe("the security log names the provider (FR-23)", () => {
  it("titles provider events", () => {
    expect(eventTitle("SIGNED_IN", "GOOGLE")).toBe("Signed in with Google");
    expect(eventTitle("SIGNED_IN", "PASSWORD")).toBe("Signed in");
    expect(eventTitle("ACCOUNT_CREATED", "GITHUB")).toBe("Account created with GitHub");
    expect(eventTitle("PROVIDER_CONNECTED", "GITHUB")).toBe("Connected GitHub");
    expect(eventTitle("PROVIDER_DISCONNECTED", "GOOGLE")).toBe("Disconnected Google");
    expect(eventTitle("PASSWORD_ADDED", null)).toBe("Password added");
  });
});
