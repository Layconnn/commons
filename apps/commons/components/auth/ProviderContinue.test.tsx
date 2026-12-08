import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  pending: { data: undefined as unknown, isError: false },
  complete: vi.fn(),
  twoStep: vi.fn(),
  taken: new Set<string>(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ verifyTwoStep: { mutateAsync: vi.fn(), isPending: false } }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ auth: { me: { invalidate: vi.fn() } }, notification: { listForUser: { reset: vi.fn() } } }),
    auth: {
      providerPending: { useQuery: () => mocks.pending },
      completeProviderSignUp: { useMutation: () => ({ mutateAsync: mocks.complete, isPending: false }) },
      providerTwoStep: { useMutation: () => ({ mutateAsync: mocks.twoStep }) },
      providerUsernameAvailable: {
        useQuery: ({ username }: { username: string }, { enabled }: { enabled: boolean }) => ({
          data: !enabled ? undefined
            : !/^[a-z0-9_]{3,30}$/.test(username) ? { available: false, reason: "invalid", message: "Use 3 to 30 letters, numbers or underscores." }
              : mocks.taken.has(username) ? { available: false, reason: "taken", username } : { available: true, reason: "free", username },
          isFetching: false,
          refetch: vi.fn(),
        }),
      },
    },
  },
}));

import { ChooseUsername, ProviderTwoStep } from "./ProviderContinue";

const signup = (overrides = {}) => ({ kind: "signup", provider: "github", email: "maya@example.com", suggestedUsername: "maya_o", photoUrl: "https://avatars.githubusercontent.com/u/1", ...overrides });

// Google and GitHub sign-in FRD: F1 / FR-3 to FR-5, F2 / FR-7, F9.6.
describe("Choose your username", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.replace.mockReset();
    mocks.complete.mockReset().mockResolvedValue({ success: true, csrfToken: "csrf-1", next: "/join/tok_1" });
    mocks.pending = { data: signup(), isError: false };
    mocks.taken = new Set();
    sessionStorage.clear();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  const settle = async () => { await act(async () => { vi.advanceTimersByTime(400); }); };

  it("shows the verified email read-only, the suggestion, and the photo ticked", async () => {
    render(<ChooseUsername />);
    await settle();
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    expect(email.value).toBe("maya@example.com");
    expect(email.readOnly).toBe(true);
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("maya_o");
    expect(screen.getByText("@maya_o is available.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /Use this photo/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("creates the account with the chosen username and photo choice, then goes to next", async () => {
    render(<ChooseUsername />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "Maya_Builds" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Use this photo/ }));
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create account" })); });
    expect(mocks.complete).toHaveBeenCalledWith({ username: "maya_builds", usePhoto: false });
    expect(sessionStorage.getItem("csrf_token")).toBe("csrf-1");
    expect(mocks.replace).toHaveBeenCalledWith("/join/tok_1");
  });

  it("a taken or invalid username can't be submitted, and says why", async () => {
    mocks.taken = new Set(["sam"]);
    render(<ChooseUsername />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "sam" } });
    await settle();
    expect(screen.getByText("That username is taken.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Create account" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "a b" } });
    await settle();
    expect(screen.getByText("Use 3 to 30 letters, numbers or underscores.")).toBeTruthy();
  });

  it("no photo from the provider: no photo choice", async () => {
    mocks.pending = { data: signup({ photoUrl: null }), isError: false };
    render(<ChooseUsername />);
    await settle();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create account" })); });
    expect(mocks.complete).toHaveBeenCalledWith({ username: "maya_o", usePhoto: false });
  });

  it("a username taken meanwhile is reported; an expired step starts again", async () => {
    mocks.complete.mockRejectedValueOnce({ data: { code: "CONFLICT" } });
    render(<ChooseUsername />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create account" })); });
    expect(screen.getByRole("alert").textContent).toBe("That username was just taken. Try another.");
    mocks.complete.mockRejectedValueOnce({ data: { code: "NOT_FOUND" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Create account" })); });
    expect(mocks.replace).toHaveBeenCalledWith("/login?error=expired");
  });

  it("an expired or different step moves the person on (F9.6)", () => {
    mocks.pending = { data: undefined, isError: true };
    render(<ChooseUsername />);
    expect(mocks.replace).toHaveBeenCalledWith("/login?error=expired");
    cleanup();
    mocks.replace.mockReset();
    mocks.pending = { data: { kind: "two-step", provider: "google", email: null }, isError: false };
    render(<ChooseUsername />);
    expect(mocks.replace).toHaveBeenCalledWith("/login/continue");
  });
});

describe("two-step after a provider", () => {
  beforeEach(() => {
    mocks.replace.mockReset();
    mocks.twoStep.mockReset().mockResolvedValue({ success: true, csrfToken: "csrf-2", next: "/start" });
    mocks.pending = { data: { kind: "two-step", provider: "google", email: null }, isError: false };
  });
  afterEach(cleanup);

  it("asks for the code, then signs in", async () => {
    render(<ProviderTwoStep />);
    expect(screen.getByText(/You signed in with/).textContent).toContain("Google");
    fireEvent.change(screen.getByLabelText("Authentication code"), { target: { value: "123456" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Verify" })); });
    expect(mocks.twoStep).toHaveBeenCalledWith({ code: "123456" });
    await act(async () => {});
    expect(mocks.replace).toHaveBeenCalledWith("/start");
  });
});
