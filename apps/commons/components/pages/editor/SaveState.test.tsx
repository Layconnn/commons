import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ERROR_COPY, SAVE_STATE_COPY } from "@/lib/pages/labels";
import { AltTextDialog } from "./AltTextDialog";
import { normalizeLink } from "./FormatBar";
import { SaveState } from "./SaveState";

// Saving (knowledge FRD, FR-20, FR-21), alt text (FR-19) and links (FR-13).

afterEach(cleanup);

describe("SaveState", () => {
  it("shows Saved and Saving", () => {
    const { rerender } = render(<SaveState state="saved" problem={null} onRetry={vi.fn()} />);
    expect(screen.getByText(SAVE_STATE_COPY.saved)).toBeTruthy();
    rerender(<SaveState state="saving" problem={null} onRetry={vi.fn()} />);
    expect(screen.getByText(SAVE_STATE_COPY.saving)).toBeTruthy();
  });

  it("offers a retry while Offline and after a refusal, with the reason", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<SaveState state="offline" problem={null} onRetry={onRetry} />);
    expect(screen.getByText(SAVE_STATE_COPY.offline)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    rerender(<SaveState state="refused" problem={ERROR_COPY.tooLarge} onRetry={onRetry} />);
    expect(screen.getByText(ERROR_COPY.tooLarge)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SAVE_STATE_COPY.refused }));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe("AltTextDialog", () => {
  it("asks for alt text, allows decorative instead, and saves a caption", () => {
    const onSave = vi.fn();
    render(<AltTextDialog initial={{ alt: null, decorative: false, caption: null }} onSave={onSave} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Describe this image" })).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Alt text" }), { target: { value: "  Sign-ups chart  " } });
    fireEvent.change(screen.getByRole("textbox", { name: /Caption/ }), { target: { value: "Week 12" } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenLastCalledWith({ alt: "Sign-ups chart", decorative: false, caption: "Week 12" });

    fireEvent.click(screen.getByRole("checkbox", { name: /Decorative image/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith({ alt: null, decorative: true, caption: "Week 12" });
  });
});

describe("normalizeLink", () => {
  it("accepts http, https, mailto and Commons paths, adds https to bare domains, refuses the rest", () => {
    expect(normalizeLink("https://a.test/x")).toBe("https://a.test/x");
    expect(normalizeLink("mailto:ada@a.test")).toBe("mailto:ada@a.test");
    expect(normalizeLink("/workspace/w/pages/p#b-1")).toBe("/workspace/w/pages/p#b-1");
    expect(normalizeLink("example.com/docs")).toBe("https://example.com/docs");
    expect(normalizeLink("javascript:alert(1)")).toBeNull();
    expect(normalizeLink("ftp://a.test")).toBeNull();
    expect(normalizeLink("  ")).toBeNull();
  });
});
