import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderUi as render } from "@/components/ui/rowMenu.testing";
import userEvent from "@testing-library/user-event";

import type { DomainView, SsoView } from "@repo/validators/enterprise";

const NAMES = ["addDomain", "checkDomain", "removeDomain", "saveConnection", "removeConnection", "startTest", "setEnabled", "setRequired"] as const;
const mocks = vi.hoisted(() => ({
  view: undefined as unknown,
  search: "",
  calls: {} as Record<string, ReturnType<typeof vi.fn>>,
  errors: {} as Record<string, unknown>,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("./useSso", async (original) => ({
  ...(await original<typeof import("./useSso")>()),
  useSso: () => ({ data: mocks.view, error: null, isFetching: false, refetch: vi.fn() }),
  useSsoActions: () => Object.fromEntries(NAMES.map((name) => [name, { mutate: mocks.calls[name], reset: vi.fn(), isPending: false, isSuccess: false, error: mocks.errors[name] ?? null, variables: undefined }])),
}));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: {} }));

import { DomainsAndSso, domainFrom } from "./DomainsAndSso";

const domain = (overrides: Partial<DomainView> = {}): DomainView => ({
  id: "d1", domain: "acme.com", token: "tok", record: { name: "_commons-verify.acme.com", value: "commons-verify=tok" }, verifiedAt: new Date("2027-01-01T10:00:00Z"), lastCheckedAt: null, checkUntil: new Date("2999-01-01"), verifiedElsewhere: false, ...overrides,
});
const connection = { issuer: "https://acme.okta.com", clientId: "client-1", jitEnabled: true, configuredAt: new Date(), updatedAt: new Date() };
const passed = { testedAt: new Date("2027-01-01T11:00:00Z"), testedBy: { id: "u1", label: "Olu" }, email: "olu@acme.com" };
const view = (overrides: Partial<SsoView> = {}): SsoView => ({
  workspaceId: "w1", redirectUri: "https://commons.example/api/auth/sso/callback", domains: [domain()], connection, test: passed, enabled: false, required: false, affectedMembers: 3, ...overrides,
});
const show = (next: SsoView, search = "") => { mocks.view = next; mocks.search = search; return render(<DomainsAndSso workspaceId="w1" />); };

// Domains and SSO (H7 FRD, F9; FR-56 to FR-58, FR-62, FR-63).
describe("DomainsAndSso", () => {
  beforeEach(() => {
    for (const name of NAMES) mocks.calls[name] = vi.fn();
    mocks.errors = {};
  });
  afterEach(cleanup);

  it("reads a domain out of what people paste", () => {
    expect(["acme.com", " https://Acme.com/about ", "ada@acme.com", "münchen.de"].map(domainFrom)).toEqual(["acme.com", "acme.com", "acme.com", "xn--mnchen-3ya.de"]);
    expect(["acme", "", "10.0.0.1", "a b.com"].map(domainFrom)).toEqual([null, null, null, null]);
  });

  it("adds a domain, shows the record of a pending one and verifies it", async () => {
    const user = userEvent.setup();
    show(view({ domains: [domain({ verifiedAt: null })], connection: null, test: null }));
    expect(screen.getByText("Waiting for DNS")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Verify: acme.com" }));
    const dialog = screen.getByRole("dialog", { name: "Verify acme.com" });
    expect((within(dialog).getByLabelText("Record name") as HTMLInputElement).value).toBe("_commons-verify.acme.com");
    expect((within(dialog).getByLabelText("Record value") as HTMLInputElement).value).toBe("commons-verify=tok");
    await user.click(within(dialog).getByRole("button", { name: "Check now" }));
    expect(mocks.calls.checkDomain).toHaveBeenCalledWith({ workspaceId: "w1", domainId: "d1" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.type(screen.getByLabelText("Add a domain"), "nope{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("Enter a domain such as acme.com.");
    await user.clear(screen.getByLabelText("Add a domain"));
    await user.type(screen.getByLabelText("Add a domain"), "ada@Acme.org{Enter}");
    expect(mocks.calls.addDomain).toHaveBeenCalledWith({ workspaceId: "w1", domain: "acme.org" }, expect.anything());
    // Nothing further works yet.
    for (const name of ["Test sign-in", "Turn on SSO", "Require SSO…"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves a connection, never shows the secret, and warns before a change turns SSO off", async () => {
    const user = userEvent.setup();
    show(view({ enabled: true, required: true }));
    expect(screen.queryByLabelText(/client secret/i)).toBeNull();
    expect((screen.getByRole("button", { name: "Save connection" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: /Create accounts/ }));
    expect(screen.queryByText(/turns SSO off/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Replace secret" }));
    await user.type(screen.getByLabelText("New client secret"), "s3cret");
    expect(screen.getByText(/Saving this turns SSO off and stops requiring it/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save connection" }));
    expect(mocks.calls.saveConnection).toHaveBeenCalledWith({ workspaceId: "w1", issuer: "https://acme.okta.com", clientId: "client-1", jitEnabled: false, clientSecret: "s3cret" }, expect.anything());
  });

  it("shows the result of a test and turns SSO on", async () => {
    const user = userEvent.setup();
    const { unmount } = show(view(), "test=passed");
    expect(screen.getByText("Test passed: signed in as olu@acme.com")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Turn on SSO" }));
    expect(mocks.calls.setEnabled).toHaveBeenCalledWith({ workspaceId: "w1", enabled: true }, expect.anything());
    unmount();
    show(view({ test: null }), "test=unverified_email");
    expect(screen.getByRole("alert").textContent).toContain("Your identity provider didn't confirm your email.");
    expect((screen.getByRole("button", { name: "Turn on SSO" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("names how many members Require SSO affects, and that the owner keeps a way in", async () => {
    const user = userEvent.setup();
    show(view({ enabled: true }));
    await user.click(screen.getByRole("button", { name: "Require SSO…" }));
    const dialog = screen.getByRole("dialog", { name: "Require SSO for acme.com?" });
    expect(dialog.textContent).toContain("3 members");
    expect(dialog.textContent).toContain("Their other sessions end now");
    expect(dialog.textContent).toContain("You keep your usual sign-in as the owner");
    await user.click(within(dialog).getByRole("button", { name: "Require SSO" }));
    expect(mocks.calls.setRequired).toHaveBeenCalledWith({ workspaceId: "w1", required: true }, expect.anything());
    expect(screen.getByText(/Your identity provider handles two-step sign-in for SSO/)).toBeTruthy();
  });
});
