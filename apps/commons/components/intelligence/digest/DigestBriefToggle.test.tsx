import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  data: undefined as undefined | { aiDigest: boolean },
  save: vi.fn(),
  pending: false,
  variables: undefined as undefined | { aiDigest?: boolean },
  error: null as null | Error,
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ preferences: { get: { setData: vi.fn() } } }),
    preferences: {
      get: { useQuery: () => ({ data: mocks.data }) },
      update: { useMutation: () => ({ mutate: mocks.save, isPending: mocks.pending, variables: mocks.variables, error: mocks.error }) },
    },
  },
}));

import { DigestBriefToggle } from "./DigestBriefToggle";

// "AI summary in my daily digest" (H6 FRD F2.1, FR-4, FR-44).
describe("DigestBriefToggle", () => {
  beforeEach(() => {
    mocks.data = { aiDigest: true };
    mocks.save.mockReset();
    mocks.pending = false;
    mocks.variables = undefined;
    mocks.error = null;
  });
  afterEach(cleanup);

  it("mirrors aiDigest as a labelled switch and saves the change", () => {
    render(<DigestBriefToggle />);
    const toggle = screen.getByRole("switch", { name: "AI summary in my daily digest" });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    expect(toggle.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "AI summary" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(mocks.save).toHaveBeenCalledWith({ aiDigest: false });
  });

  it("shows the new value while it saves, and the saved value after", () => {
    mocks.pending = true;
    mocks.variables = { aiDigest: false };
    render(<DigestBriefToggle />);
    expect((screen.getByRole("switch", { name: "AI summary in my daily digest" }) as HTMLInputElement).checked).toBe(false);
    cleanup();
    mocks.pending = false;
    mocks.data = { aiDigest: false };
    render(<DigestBriefToggle />);
    expect((screen.getByRole("switch", { name: "AI summary in my daily digest" }) as HTMLInputElement).checked).toBe(false);
  });

  it("renders nothing until the settings load, and says when a save fails", () => {
    mocks.data = undefined;
    const { container } = render(<DigestBriefToggle />);
    expect(container.innerHTML).toBe("");
    cleanup();
    mocks.data = { aiDigest: true };
    mocks.error = new Error("nope");
    render(<DigestBriefToggle />);
    expect(screen.getByRole("alert").textContent).toBe("Could not save. Try again.");
  });
});
