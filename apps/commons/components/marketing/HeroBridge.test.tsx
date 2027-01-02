import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HeroBridge, WAIT_MS } from "./HeroBridge";

// Shows or hides the bridge, as scrolling would.
let see: (ratio: number) => void = () => undefined;
const pier = (name: RegExp) => screen.getByRole("button", { name });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const reduce = (matches: boolean) => vi.stubGlobal("matchMedia", () => ({ matches, addEventListener: () => undefined, removeEventListener: () => undefined }));

describe("HeroBridge", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    reduce(false);
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: (entries: { intersectionRatio: number }[]) => void) { see = (intersectionRatio) => act(() => callback([{ intersectionRatio }])); }
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("starts whole, and every reason says when it was true", () => {
    render(<HeroBridge />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Heroku has a free tier Still true on 1 November 2022",
      "Node 18 gets security fixes Still true on 1 November 2022",
      "Redis is BSD licensed Still true on 1 November 2022",
      "Terraform is open source Still true on 1 November 2022",
      "PostgreSQL is open source Still true on 1 January 2027",
    ]);
    expect(screen.getByText(/^Example/)).toBeTruthy();
  });

  it("loses Redis 1.5 s after half of it is in view, not before", () => {
    render(<HeroBridge />);
    wait(5_000);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("false");
    see(0.3);
    wait(5_000);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("false");
    see(0.6);
    wait(WAIT_MS - 1);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("false");
    wait(1);
    expect(pier(/Redis/).textContent).toBe("Redis is BSD licensed No longer true since 20 March 2024");
    expect(screen.getByRole("status").textContent).toContain("On 20 March 2024 Redis announced it was leaving the BSD license.");
    // Commons does not reopen decisions by itself yet.
    expect(screen.queryByText("Reopened")).toBeNull();
    expect(screen.getAllByText("Time to revisit")).toHaveLength(2);
  });

  it("waits again from the start when it leaves the screen first", () => {
    render(<HeroBridge />);
    see(0.6);
    wait(1_000);
    see(0.2);
    wait(5_000);
    see(0.6);
    wait(1_000);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("false");
    wait(500);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("true");
  });

  it("is the visitor's once they touch it: nothing falls by itself, and a pier drops and comes back", () => {
    render(<HeroBridge />);
    see(1);
    fireEvent.click(pier(/Terraform is/));
    wait(5_000);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("false");
    expect(pier(/Terraform is/).textContent).toContain("since 10 August 2023");
    fireEvent.click(pier(/Terraform is/));
    expect(pier(/Terraform is/).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toContain("Each arch is a decision.");
  });

  it("never drops PostgreSQL", () => {
    render(<HeroBridge />);
    fireEvent.click(pier(/PostgreSQL/));
    expect(pier(/PostgreSQL/).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("status").textContent).toContain("PostgreSQL is still open source, so nothing moves.");
  });

  it("is already down with reduced motion", () => {
    reduce(true);
    render(<HeroBridge />);
    expect(pier(/Redis/).getAttribute("aria-pressed")).toBe("true");
  });

  it("carries the fallen bridge for a page without JavaScript", () => {
    const html = renderToString(<HeroBridge />);
    const plain = /<noscript>(.*)<\/noscript>/.exec(html)![1]!;
    expect(plain).toContain("[data-hero-bridge]{display:none}");
    expect(plain).toContain("since 20 March 2024");
    expect(plain).toContain("needs another look.");
    expect(plain).not.toContain("Select any pier");
    expect(html.replace(plain, "")).not.toContain("No longer true");
  });
});
