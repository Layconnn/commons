import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CopyBranchName } from "./CopyBranchName";

// Copy branch name (work FRD, FR-55).
describe("CopyBranchName", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("copies the lower-case key and title slug and announces it", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<CopyBranchName prefix="COM" number={42} title="Add the search index!" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy branch name" })); });
    expect(writeText).toHaveBeenCalledWith("com-42-add-the-search-index");
    expect(screen.getByRole("status").textContent).toBe("Copied branch name com-42-add-the-search-index");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("shows the name to copy by hand when the clipboard is blocked", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    render(<CopyBranchName prefix="COM" number={7} title="Ship" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy branch name" })); });
    expect(screen.getByText("com-7-ship")).toBeTruthy();
  });
});
