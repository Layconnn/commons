import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

type Reasons = { holding: number; failed: number; gaveWay: { id: string; text: string; decision: { id: string; workspaceId: string; question: string } }[] };
const mocks = vi.hoisted(() => ({ data: undefined as unknown, error: null as unknown, isLoading: false }));
vi.mock("@/hooks/useHome", () => ({ useHomeReasons: () => ({ data: mocks.data, error: mocks.error, isLoading: mocks.isLoading, isFetching: false, refetch: vi.fn() }) }));

import { ReliedOn, holdingLine } from "./ReliedOn";

const show = (data: Reasons) => { mocks.data = data; return render(<ReliedOn />).container; };

describe("ReliedOn", () => {
  beforeEach(() => { mocks.data = undefined; mocks.error = null; mocks.isLoading = false; });
  afterEach(cleanup);

  it("counts what a person marked, never as checked, and names what gave way", () => {
    const page = show({ holding: 13, failed: 1, gaveWay: [{ id: "a", text: "Redis is BSD licensed", decision: { id: "d", workspaceId: "w", question: "Sessions live in Redis" } }] });
    expect(screen.getByText("13 of 14 reasons are marked as holding.")).toBeTruthy();
    const gone = screen.getByRole("list", { name: "Marked as no longer true" });
    expect(gone.textContent).toBe("“Redis is BSD licensed” is marked as no longer true, in Sessions live in Redis");
    expect(within(gone).getByRole("link").getAttribute("href")).toBe("/workspace/w/decisions/d");
    expect(page.textContent).not.toMatch(/still (true|hold)/i);
    // One pier each, and the one that gave way is the last, lower.
    expect(page.querySelectorAll("rect[height='33']")).toHaveLength(14);
    expect(page.querySelectorAll(".fill-pier-broken")).toHaveLength(1);
  });

  it("draws up to three rows, then says it in words only", () => {
    expect(show({ holding: 45, failed: 0, gaveWay: [] }).querySelectorAll("rect[height='9']")).toHaveLength(3);
    cleanup();
    expect(show({ holding: 61, failed: 0, gaveWay: [] }).querySelector("svg")).toBeNull();
    expect(screen.getByText("All 61 reasons are marked as holding.")).toBeTruthy();
  });

  it("explains an empty count, and loads and fails on its own", () => {
    show({ holding: 0, failed: 0, gaveWay: [] });
    expect(screen.getByText(/Write down what a decision rests on/)).toBeTruthy();
    cleanup();
    mocks.data = undefined; mocks.isLoading = true;
    render(<ReliedOn />);
    expect(screen.getByRole("status", { name: "Loading reasons" })).toBeTruthy();
    cleanup();
    mocks.isLoading = false; mocks.error = new Error("down");
    render(<ReliedOn />);
    expect(screen.getByText("Could not load reasons")).toBeTruthy();
  });

  it("counts one in words", () => {
    expect(holdingLine(1, 0)).toBe("The one reason written down is marked as holding.");
    expect(holdingLine(0, 1)).toBe("The one reason written down is marked as no longer true.");
    expect(holdingLine(1, 2)).toBe("1 of 3 reasons is marked as holding.");
  });
});
