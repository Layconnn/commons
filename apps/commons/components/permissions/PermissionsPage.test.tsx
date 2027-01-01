import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CapabilityExplain, CapabilityRow, PermissionsMatrix } from "@repo/validators/enterprise";

import { CAPABILITIES } from "@/lib/enterprise/capabilities";

const mocks = vi.hoisted(() => ({
  matrix: undefined as unknown,
  explain: {} as Record<string, unknown>,
  role: "OWNER" as "OWNER" | "ADMIN" | "MEMBER",
  setLowestRole: vi.fn(),
  addGrant: vi.fn(),
  removeGrant: vi.fn(),
  failure: null as null | { message: string; data: { code: string } },
  mine: undefined as unknown,
}));

const people = [
  { userId: "u-olu", role: "OWNER", user: { name: "Olu Owner", username: "olu" } },
  { userId: "u-ada", role: "MEMBER", user: { name: "Ada Lovelace", username: "ada" } },
  { userId: "u-sam", role: "MEMBER", user: { name: null, username: "sam" } },
];
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u-olu" } }) }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ role: mocks.role, data: mocks.mine, isLoading: false, denied: false, can: () => false, denies: () => false }) }));
vi.mock("@/lib/trpc/api-client", () => {
  const invalidate = vi.fn().mockResolvedValue(undefined);
  const mutation = (name: "setLowestRole" | "addGrant" | "removeGrant") => ({
    useMutation: () => ({
      isPending: false, variables: undefined, reset: vi.fn(), error: name === "setLowestRole" ? mocks.failure : null,
      mutate: (input: unknown, options?: { onSuccess?: () => void }) => { mocks[name](input); options?.onSuccess?.(); },
    }),
  });
  return { trpc: {
    useUtils: () => ({ permissions: { matrix: { invalidate }, mine: { invalidate }, explain: { invalidate } }, channel: { creationPolicy: { invalidate } } }),
    permissions: {
      matrix: { useQuery: () => ({ data: mocks.matrix, error: null, isFetching: false, refetch: vi.fn() }) },
      explain: { useQuery: ({ userId }: { userId: string }) => ({ data: mocks.explain[userId], error: null, isFetching: false, refetch: vi.fn() }) },
      setLowestRole: mutation("setLowestRole"), addGrant: mutation("addGrant"), removeGrant: mutation("removeGrant"),
    },
    workspace: { listMembers: { useInfiniteQuery: () => ({ data: { pages: [{ items: people }] }, error: null, isLoading: false, hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: vi.fn() }) } },
  } };
});

import { AuthorityNote } from "./AuthorityNote";
import { PermissionsPage } from "./PermissionsPage";
import { YourPermissions } from "./YourPermissions";

const architecture = { id: "t1", handle: "architecture", name: "Architecture" };
const at = new Date("2027-01-02T10:00:00Z");
function matrix(canEdit: boolean, patch: Partial<Record<string, Partial<CapabilityRow>>> = {}): PermissionsMatrix {
  return {
    canEdit, teams: [architecture], grantCount: 2, grantLimit: 50,
    rows: CAPABILITIES.map((item) => ({
      capability: item.key, label: item.label, description: item.description, lowestRole: item.defaultLowest, defaultLowest: item.defaultLowest,
      allowedLowest: [...item.allowedLowest], grantable: item.grants, grants: [], ...patch[item.key],
    })),
  };
}
const granted = { FINALIZE_DECISION: { grants: [
  { id: "g1", capability: "FINALIZE_DECISION" as const, scope: "TEAM_OWN" as const, target: { kind: "team" as const, teamId: "t2", handle: "platform", name: "Platform", archived: true }, createdAt: at },
  { id: "g2", capability: "FINALIZE_DECISION" as const, scope: "ALL" as const, target: { kind: "person" as const, userId: "u-ada", label: "Ada Lovelace" }, createdAt: at },
] } };
const answers = (userId: string, role: CapabilityExplain["role"]): CapabilityExplain => ({
  workspaceId: "w1", userId, role, pages: [],
  capabilities: [
    { capability: "CREATE_PAGE", allowed: true, teamOwnOnly: [], reasons: [{ kind: "role", role }] },
    { capability: "FINALIZE_DECISION", allowed: false, teamOwnOnly: ["t1"], reasons: [{ kind: "grant", teamId: "t1", teamHandle: "architecture", scope: "TEAM_OWN" }] },
    { capability: "VIEW_AUDIT_LOG", allowed: false, teamOwnOnly: [], reasons: [{ kind: "none" }] },
  ],
});
const row = (name: string) => screen.getByRole("rowheader", { name: new RegExp(`^${name}`) }).closest("tr")!;

describe("PermissionsPage (H7 FR-15, FR-16, FR-19)", () => {
  beforeEach(() => {
    mocks.role = "OWNER"; mocks.failure = null; mocks.matrix = matrix(true, granted); mocks.mine = undefined;
    mocks.explain = { "u-olu": answers("u-olu", "OWNER"), "u-ada": answers("u-ada", "MEMBER") };
    mocks.setLowestRole.mockReset(); mocks.addGrant.mockReset(); mocks.removeGrant.mockReset();
  });
  afterEach(() => cleanup());

  it("lets the owner choose allowed lowest roles only, and says it applied", () => {
    render(<PermissionsPage workspaceId="w1" />);
    const select = screen.getByRole("combobox", { name: "Lowest role for “Finalize decisions”" });
    expect(within(select).getAllByRole("option").map((item) => item.textContent)).toEqual(["Members and above", "Admins and the owner", "Owner only"]);
    fireEvent.change(select, { target: { value: "MEMBER" } });
    expect(mocks.setLowestRole).toHaveBeenCalledWith({ workspaceId: "w1", capability: "FINALIZE_DECISION", lowestRole: "MEMBER" });
    expect(screen.getByText("Permissions updated. Changes apply now.")).toBeTruthy();
  });

  it("shows grants with their limits, and removes one", () => {
    render(<PermissionsPage workspaceId="w1" />);
    const grants = within(row("Finalize decisions")).getByRole("list", { name: "Granted “Finalize decisions”" });
    expect(within(grants).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["@platform · own decisions · archived, not applied", "Ada Lovelace"]);
    fireEvent.click(within(grants).getByRole("button", { name: "Remove “Finalize decisions” from Ada Lovelace" }));
    expect(mocks.removeGrant).toHaveBeenCalledWith({ grantId: "g2" });
    expect(within(row("Create channels")).getByText("By role only")).toBeTruthy();
    expect(within(row("Create channels")).queryByRole("button")).toBeNull();
  });

  it("grants finalize to a team for its own decisions", () => {
    render(<PermissionsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Add grant for “Finalize decisions”" }));
    const dialog = screen.getByRole("dialog", { name: "Grant “Finalize decisions”" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Grant permission" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose a team.");
    expect(mocks.addGrant).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Team" }), { target: { value: "t1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Grant permission" }));
    expect(mocks.addGrant).toHaveBeenCalledWith({ workspaceId: "w1", capability: "FINALIZE_DECISION", target: { teamId: "t1" }, scope: "TEAM_OWN" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("grants a people-only permission to a person, leaving out the owner and current holders", () => {
    render(<PermissionsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Add grant for “View the audit log”" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    const person = within(dialog).getByRole("combobox", { name: "Person" });
    expect(within(person).getAllByRole("option").map((item) => item.textContent)).toEqual(["Choose a person", "Ada Lovelace", "sam"]);
    fireEvent.change(person, { target: { value: "u-sam" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Grant permission" }));
    expect(mocks.addGrant).toHaveBeenCalledWith({ workspaceId: "w1", capability: "VIEW_AUDIT_LOG", target: { userId: "u-sam" }, scope: "ALL" });
  });

  it("is read-only for everyone else", () => {
    mocks.role = "MEMBER"; mocks.matrix = matrix(false, granted);
    render(<PermissionsPage workspaceId="w1" />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(within(row("Finalize decisions")).getByText("Admins and the owner")).toBeTruthy();
    expect(screen.getByText(/Only the workspace owner can change permissions/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What you can do" })).toBeTruthy();
  });

  it("explains what a chosen person can do and why", () => {
    render(<PermissionsPage workspaceId="w1" />);
    fireEvent.change(screen.getByRole("combobox", { name: "Person" }), { target: { value: "u-ada" } });
    const items = within(screen.getByRole("list", { name: "What Ada Lovelace can do" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual(["Create pagesMember roleYes", "Finalize decisionsGrant through @architecture, own decisions onlySometimes", "View the audit logNot allowedNo"]);
  });

  it("repeats the server's reason when a change is refused", () => {
    mocks.failure = { message: "Choose Members or Admins.", data: { code: "BAD_REQUEST" } };
    render(<PermissionsPage workspaceId="w1" />);
    expect(screen.getByRole("alert").textContent).toBe("Choose Members or Admins.");
  });

  it("opens Your permissions in Settings on request", () => {
    mocks.mine = answers("u-olu", "OWNER");
    render(<YourPermissions workspaceId="w1" workspaceName="Acme" />);
    const button = screen.getByRole("button", { name: "Your permissions in Acme" });
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(within(screen.getByRole("list", { name: "Your permissions in Acme" })).getByText("Owner role")).toBeTruthy();
  });

  it("notes the authority on a finalize stamp (FR-18)", () => {
    const { container, rerender } = render(<AuthorityNote authority="role:ADMIN" />);
    expect(container.textContent).toBe(" (Admin)");
    rerender(<AuthorityNote authority="grant:team:t1" team={architecture} />);
    expect(container.textContent).toBe(" (Architecture team grant)");
    rerender(<AuthorityNote authority={null} />);
    expect(container.textContent).toBe("");
  });
});
