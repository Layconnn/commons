import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ params: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.params) }));

import { DecisionsNav, viewOf } from "./DecisionsNav";

const workspaceId = "c000000000000000000000001";

describe("DecisionsNav", () => {
  afterEach(cleanup);

  it("maps layout segments to views; a record belongs to the list", () => {
    expect(viewOf(null)).toBe("list");
    expect(viewOf("c000000000000000000000002")).toBe("list");
    expect(viewOf("timeline")).toBe("timeline");
    expect(viewOf("health")).toBe("health");
    expect(viewOf("graph")).toBe("graph");
  });

  it("marks the current view and carries the filters each view offers", () => {
    mocks.params = "type=ADR&owner=none&health=no-owner";
    render(<DecisionsNav workspaceId={workspaceId} current="list" />);
    expect(screen.getByRole("navigation", { name: "Decision views" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "List" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Timeline" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: "List" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions?type=ADR&owner=none&health=no-owner`);
    expect(screen.getByRole("link", { name: "Timeline" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/timeline?type=ADR&owner=none`);
    expect(screen.getByRole("link", { name: "Graph" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/graph?type=ADR`);
    expect(screen.getByRole("link", { name: "Health" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/health`);
  });
});
