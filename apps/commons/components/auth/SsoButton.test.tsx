import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), submit: vi.fn(), assign: vi.fn() }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { useUtils: () => ({ sso: { lookup: { fetch: mocks.lookup } } }) } }));

import { ProviderError } from "./ProviderButtons";
import { SsoButton } from "./SsoButton";
import { authErrorMessage } from "./authError";

// Continue with SSO (H7 FRD, F9.4, FR-59), inside the sign-in form as it is used.
describe("Continue with SSO", () => {
  beforeEach(() => {
    mocks.lookup.mockReset();
    mocks.submit.mockReset();
    mocks.assign.mockReset();
    vi.stubGlobal("location", { ...window.location, search: "?next=%2Finbox", assign: mocks.assign });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

  const open = async () => {
    const user = userEvent.setup();
    render(<form onSubmit={(event) => { event.preventDefault(); mocks.submit(); }}><SsoButton intent="login" /></form>);
    await user.click(screen.getByRole("button", { name: "Continue with SSO" }));
    return { user, field: screen.getByRole("textbox", { name: "Work address" }) };
  };

  it("asks for the email, then opens the identity provider and keeps where to go next", async () => {
    mocks.lookup.mockResolvedValue({ sso: true });
    const { user, field } = await open();
    expect(document.activeElement).toBe(field);
    // Enter goes on; the form around it is never submitted.
    await user.type(field, "ada@acme.com{Enter}");
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith("/api/auth/sso/start?email=ada%40acme.com&next=%2Finbox"));
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("says when SSO isn't set up, when the address is incomplete and when there were too many tries", async () => {
    const { user, field } = await open();
    await user.type(field, "ada{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("Enter your work email.");
    expect(mocks.lookup).not.toHaveBeenCalled();
    mocks.lookup.mockResolvedValueOnce({ sso: false });
    await user.type(field, "@acme.com");
    await user.click(screen.getByRole("button", { name: "Go to your provider" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Single sign-on isn't set up for this address.");
    mocks.lookup.mockRejectedValueOnce({ data: { code: "TOO_MANY_REQUESTS" } });
    await user.click(screen.getByRole("button", { name: "Go to your provider" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Too many attempts."));
    expect(mocks.assign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Continue with SSO" })));
  });
});

describe("single sign-on messages on the sign-in page", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });
  const at = (search: string) => { vi.stubGlobal("location", { ...window.location, search }); render(<ProviderError />); };

  it("explains a code it knows and ignores others", () => {
    at("?error=sso_unverified_email");
    expect(screen.getByRole("alert").textContent).toContain("Your identity provider didn't confirm your email.");
    cleanup();
    at("?error=sso_%3Cb%3E");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the workspace from the tab's own storage, only for that code", () => {
    sessionStorage.setItem("auth_notice", JSON.stringify({ code: "sso_required", message: "Acme requires single sign-on for acme.com addresses. Continue with SSO." }));
    at("?error=sso_required&provider=google");
    expect(screen.getByRole("alert").textContent).toContain("Acme requires single sign-on for acme.com addresses.");
    cleanup();
    at("?error=sso_guest");
    expect(screen.getByRole("alert").textContent).toContain("You're a guest in this workspace");
  });

  it("a refused password shows the server's sentence", () => {
    const refused = { message: "Acme requires single sign-on for acme.com addresses. Continue with SSO.", data: { code: "FORBIDDEN" } };
    expect(authErrorMessage(refused, "login")).toBe(refused.message);
  });
});
