import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  providers: ["google", "github"] as string[],
  start: vi.fn(),
  assign: vi.fn(),
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    auth: {
      providers: { useQuery: () => ({ data: mocks.providers }) },
      providerStart: { useMutation: () => ({ mutateAsync: mocks.start }) },
    },
  },
}));

import { ProviderButtons, ProviderError, providerErrorMessage } from "./ProviderButtons";

// Google and GitHub sign-in FRD: FR-1 (buttons), FR-19 (next), F9 (messages),
// NFR-4 (real buttons with text labels).
describe("ProviderButtons", () => {
  beforeEach(() => {
    mocks.providers = ["google", "github"];
    mocks.start.mockReset().mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=x" });
    mocks.assign.mockReset();
    vi.stubGlobal("location", { ...window.location, search: "?next=%2Fjoin%2Ftok_1", assign: mocks.assign });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows a labelled button for each provider set up here, then an or divider", () => {
    render(<ProviderButtons />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue with GitHub" })).toBeTruthy();
    // The buttons sit under the email form, so "or" comes before them.
    expect(screen.getByRole("separator", { name: "or" }).compareDocumentPosition(screen.getByRole("button", { name: "Continue with Google" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("separator", { name: "or" })).toBeTruthy();
  });

  it("shows nothing when no provider is set up (previews, FRD F9.5)", () => {
    mocks.providers = [];
    const { container } = render(<ProviderButtons />);
    expect(container.innerHTML).toBe("");
    mocks.providers = ["github"];
    render(<ProviderButtons />);
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue with GitHub" })).toBeTruthy();
  });

  it("starts the flow with this page's next and goes to the provider", async () => {
    render(<ProviderButtons />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=x"));
    expect(mocks.start).toHaveBeenCalledWith({ provider: "google", intent: "signin", next: "/join/tok_1" });
    expect((screen.getByRole("button", { name: "Continue with GitHub" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an explicit next wins, and a failed start says so and frees the buttons", async () => {
    mocks.start.mockRejectedValueOnce({ data: { code: "TOO_MANY_REQUESTS" } });
    render(<ProviderButtons next="/join/abc" divider={false} />);
    expect(screen.queryByRole("separator")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue with GitHub" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Too many attempts. Please wait a moment and try again.");
    expect(mocks.start).toHaveBeenCalledWith({ provider: "github", intent: "signin", next: "/join/abc" });
    expect((screen.getByRole("button", { name: "Continue with GitHub" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("provider error messages (FRD F9)", () => {
  afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

  it("names the provider and never shows for an unknown code", () => {
    expect(providerErrorMessage("cancelled", "google")).toBe("Sign-in with Google was cancelled. You can try again or use another way.");
    expect(providerErrorMessage("unverified_email", "github")).toBe("Your GitHub account has no verified email. Add one at GitHub, or sign up with email.");
    expect(providerErrorMessage("expired", null)).toBe("That sign-in link has expired. Please try again.");
    expect(providerErrorMessage("provider", "github")).toBe("Sign-in with GitHub didn’t finish. You can try again or use another way.");
    expect(providerErrorMessage("rate", "google")).toBe("Too many attempts. Please wait a moment and try again.");
    expect(providerErrorMessage("<script>", "google")).toBeNull();
    expect(providerErrorMessage(null, null)).toBeNull();
  });

  it("is announced from the page address", () => {
    window.history.replaceState(null, "", "/login?error=cancelled&provider=github");
    render(<ProviderError />);
    expect(screen.getByRole("alert").textContent).toBe("Sign-in with GitHub was cancelled. You can try again or use another way.");
  });
});
