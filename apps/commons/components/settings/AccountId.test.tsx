import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { AccountId } from "./AccountId";

const ID = `c${"a".repeat(24)}`;
const clipboard = (writeText: (text: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
afterEach(cleanup);

describe("Account ID", () => {
  it("shows the id and copies exactly that", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    render(<AccountId id={ID} />);
    expect(screen.getByText(ID)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy account ID" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Account ID copied."));
    expect(writeText).toHaveBeenCalledWith(ID);
  });

  it("selects the id when the browser refuses to copy", async () => {
    clipboard(vi.fn().mockRejectedValue(new Error("denied")));
    render(<AccountId id={ID} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy account ID" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("The ID is selected"));
    expect(window.getSelection()?.toString()).toBe(ID);
  });
});
