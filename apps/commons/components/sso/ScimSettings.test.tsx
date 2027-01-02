import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { chooseRowAction, renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiTokenView, ScimView } from "@repo/validators/enterprise";

const mocks = vi.hoisted(() => {
  const action = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown });
  return { action, view: {} as Record<string, unknown>, create: action(), revoke: action() };
});

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/hooks/useScim", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useScim")>("@/hooks/useScim");
  return { scimError: actual.scimError, useScim: () => ({ view: mocks.view, create: mocks.create, revoke: mocks.revoke }) };
});

import { ScimSettings } from "./ScimSettings";

const token = (overrides: Partial<ApiTokenView> = {}): ApiTokenView => ({
  id: "abcd12345678", kind: "SCIM", name: "Okta", prefix: "cmns_scim_abcd…", lastFour: "wxyz", scopes: [], workspaces: [], owner: { id: "u1", label: "Ada" },
  createdAt: new Date("2027-01-02T10:00:00Z"), lastUsedAt: null, expiresAt: null, revokedAt: null, ...overrides,
});
const show = (overrides: Partial<ScimView> = {}) => {
  mocks.view = { data: { workspaceId: "w1", baseUrl: "https://c.test/api/scim/v2", requirementsMet: true, missing: [], tokens: [], ...overrides }, isLoading: false, isFetching: false, refetch: vi.fn() };
  return render(<ScimSettings workspaceId="w1" />);
};

beforeEach(() => { mocks.create = mocks.action(); mocks.revoke = mocks.action(); });
afterEach(() => cleanup());

describe("ScimSettings (H7 FRD, F10.1, FR-64)", () => {
  it("says what is missing and where to do it, and offers no token until then", () => {
    show({ requirementsMet: false, missing: ["domain", "connection"] });
    const before = screen.getByRole("region", { name: "Before you can add a token" });
    expect(within(before).getAllByRole("listitem")).toHaveLength(2);
    expect(within(before).getByRole("link", { name: "Open Domains and SSO" }).getAttribute("href")).toBe("/workspace/w1/settings/sso");
    expect((screen.getByRole("button", { name: "New token" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the address, the tokens without their secret, and the audit log's SCIM entries", () => {
    show({ tokens: [token(), token({ id: "b", name: "Entra", lastUsedAt: new Date(Date.now() - 120_000) })] });
    expect((screen.getByRole("textbox", { name: "Base URL" }) as HTMLInputElement).value).toBe("https://c.test/api/scim/v2");
    const rows = within(screen.getByRole("table", { name: "SCIM tokens" })).getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("Never used");
    expect(rows[1]!.textContent).toContain("2 minutes ago");
    expect(screen.getByRole("link", { name: "See recent SCIM changes" }).getAttribute("href")).toBe("/workspace/w1/settings/audit?via=SCIM");
  });

  it("stops at three tokens", () => {
    show({ tokens: [token(), token({ id: "b" }), token({ id: "c" })] });
    expect((screen.getByRole("button", { name: "New token" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/the most SCIM tokens it can/)).toBeTruthy();
  });

  it("asks for a name, then shows the token once and forgets it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "New token" }));
    const dialog = screen.getByRole("dialog", { name: "New SCIM token" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Give the token a name.");
    expect(mocks.create.mutate).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "  Okta " } });
    mocks.create.mutate.mockImplementation((_input: unknown, options: { onSuccess: (result: unknown) => void }) => options.onSuccess({ token: token(), secret: "cmns_scim_shown-once" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(mocks.create.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", name: "Okta" });
    const reveal = screen.getByRole("dialog", { name: "Your new token" });
    expect((within(reveal).getByRole("textbox", { name: "Token" }) as HTMLInputElement).value).toBe("cmns_scim_shown-once");
    fireEvent.click(within(reveal).getByRole("button", { name: "Done" }));
    expect(screen.queryByDisplayValue("cmns_scim_shown-once")).toBeNull();
    expect(mocks.create.reset).toHaveBeenCalledTimes(2);
  });

  it("asks before revoking, and says why it failed", async () => {
    mocks.revoke.error = { data: { code: "FORBIDDEN" }, message: "x" };
    show({ tokens: [token()] });
    await chooseRowAction("Okta", "Revoke token");
    const dialog = await screen.findByRole("dialog", { name: "Revoke Okta?" });
    expect(within(dialog).getByRole("alert").textContent).toBe("Only the workspace owner can change SCIM.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke token" }));
    expect(mocks.revoke.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", tokenId: "abcd12345678" });
  });
});
