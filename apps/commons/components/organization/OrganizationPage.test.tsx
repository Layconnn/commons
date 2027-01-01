import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CapabilityExplain } from "@repo/validators/enterprise";

const mocks = vi.hoisted(() => ({
  query: { data: undefined, error: null, isLoading: false } as { data: unknown; error: null | { data: { code: string } }; isLoading: boolean },
  pathname: "/workspace/w1/settings/teams",
}));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Acme" } }) }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { permissions: { mine: { useQuery: () => mocks.query } } } }));
// The pages as they will be once every row is in.
vi.mock("@/lib/enterprise/capabilities", async (original) => {
  const actual = await original<typeof import("@/lib/enterprise/capabilities")>();
  return { ...actual, ORGANIZATION_PAGES: actual.ORGANIZATION_PAGES.map((page) => ({ ...page, built: page.key !== "scim" })) };
});

import { useCapabilities } from "@/hooks/useCapabilities";
import { OrganizationPage } from "./OrganizationPage";

const answer = (role: CapabilityExplain["role"], pages: string[], capabilities: CapabilityExplain["capabilities"] = []): CapabilityExplain =>
  ({ workspaceId: "w1", userId: "u1", role, capabilities, pages });

describe("the Organization group (H7 FR-1)", () => {
  beforeEach(() => { mocks.query = { data: undefined, error: null, isLoading: false }; });
  afterEach(() => cleanup());

  it("lists the viewer's built pages and marks the current one", () => {
    mocks.query.data = answer("OWNER", ["teams", "permissions", "scim"]);
    render(<OrganizationPage workspaceId="w1" page="teams" description="Groups.">Body</OrganizationPage>);
    expect(screen.getByRole("heading", { level: 1, name: "Teams" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Organization" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Teams" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Permissions" }).getAttribute("href")).toBe("/workspace/w1/settings/permissions");
    expect(screen.queryByRole("link", { name: "SCIM" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
    expect(screen.getByText("Body")).toBeTruthy();
  });

  it("says so when the page is not theirs, and shows nothing of it", () => {
    mocks.query.data = answer("MEMBER", ["teams", "permissions"]);
    render(<OrganizationPage workspaceId="w1" page="audit" description="Events.">Secret body</OrganizationPage>);
    expect(screen.getByText("You don't have access to this page.")).toBeTruthy();
    expect(screen.queryByText("Secret body")).toBeNull();
  });

  it("treats a guest like a stranger", () => {
    mocks.query = { data: undefined, error: { data: { code: "NOT_FOUND" } }, isLoading: false };
    render(<OrganizationPage workspaceId="w1" page="teams" description="Groups.">Secret body</OrganizationPage>);
    expect(screen.getByText("You don't have access to this page.")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Organization" })).toBeNull();
    expect(screen.queryByText("Secret body")).toBeNull();
  });

  it("answers can() from roles and team grants", () => {
    mocks.query.data = answer("MEMBER", [], [{ capability: "FINALIZE_DECISION", allowed: false, teamOwnOnly: ["t1"], reasons: [{ kind: "grant", teamId: "t1", teamHandle: "architecture", scope: "TEAM_OWN" }] }]);
    const seen: boolean[] = [];
    function Probe() {
      const { can } = useCapabilities("w1");
      seen.push(can("FINALIZE_DECISION"), can("FINALIZE_DECISION", { teamId: "t1" }), can("FINALIZE_DECISION", { teamId: "t2" }), can("CREATE_PAGE"));
      return null;
    }
    render(<Probe />);
    expect(seen.slice(0, 4)).toEqual([false, true, false, false]);
  });
});
