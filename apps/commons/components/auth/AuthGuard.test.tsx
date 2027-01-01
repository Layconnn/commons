import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  refetch: vi.fn(),
  auth: { me: { isLoading: true, isFetching: false, isError: false, error: null as null | { message: string; data?: { code?: string } }, data: undefined as unknown, refetch: vi.fn() } },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));

import { AuthGuard } from "@/components/auth/AuthGuard";
import { clearCsrfToken, csrfFetch } from "@/lib/trpc/csrf";

describe("AuthGuard", () => {
  afterEach(() => {
    cleanup();
    mocks.replace.mockReset();
    mocks.refetch.mockReset();
    vi.unstubAllGlobals();
    clearCsrfToken();
  });

  it("keeps the tab to the account it first showed until the person signs in again (#530)", async () => {
    const signedInAs = (id: string) => { mocks.auth.me = { isLoading: false, isFetching: false, isError: false, error: null, data: { id }, refetch: mocks.refetch }; };
    const sent = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (input === "/api/auth/csrf") return Response.json({ csrfToken: "bens", userId: "ben" });
      sent();
      return Response.json([]);
    }));
    signedInAs("ada");
    const { rerender } = render(<AuthGuard><p>Protected content</p></AuthGuard>);
    signedInAs("ben");
    rerender(<AuthGuard><p>Protected content</p></AuthGuard>);
    await expect(csrfFetch("/api/trpc/profile.update", { method: "POST" })).rejects.toThrow("different account");
    expect(sent).not.toHaveBeenCalled();
  });

  it("does not render protected content while checking the session", () => {
    mocks.auth.me = { isLoading: true, isFetching: false, isError: false, error: null, data: undefined, refetch: mocks.refetch };
    render(<AuthGuard><p>Protected content</p></AuthGuard>);

    expect(screen.getByText("Checking your session...")).toBeTruthy();
    expect(screen.queryByText("Protected content")).toBeNull();
  });

  it("redirects unauthenticated users to sign in", async () => {
    mocks.auth.me = {
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { message: "Authentication required", data: { code: "UNAUTHORIZED" } },
      data: undefined,
      refetch: mocks.refetch,
    };
    render(<AuthGuard><p>Protected content</p></AuthGuard>);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login"));
  });

  it("shows a safe service error with retry without rendering protected content", async () => {
    mocks.auth.me = {
      isLoading: false,
      isFetching: false,
      isError: true,
      error: { message: "Database unavailable", data: { code: "INTERNAL_SERVER_ERROR" } },
      data: undefined,
      refetch: mocks.refetch,
    };
    render(<AuthGuard><p>Protected content</p></AuthGuard>);

    expect(screen.getByText("Could not verify your session")).toBeTruthy();
    expect(screen.queryByText("Database unavailable")).toBeNull();
    expect(screen.queryByText("Protected content")).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });
});
