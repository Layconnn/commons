import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, openRowMenu, renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditEntry, AuditPage } from "@repo/validators/enterprise";

// The audit log on the client (H7 FRD, FR-27 to FR-31, NFR-5): rows with the
// role at the time and now, details, filters in the address, new entries
// that wait for the reader, and the export menu.

const person = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
  list: { data: undefined as { pages: unknown[] } | undefined, error: null as null | { data?: { code: string } }, isLoading: false, isFetching: false, hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: vi.fn(), refetch: vi.fn() },
  listInputs: [] as unknown[],
  count: 0,
  countInputs: [] as Array<{ since: string }>,
  setInfiniteData: vi.fn(),
  exportAsync: vi.fn(),
  exportError: null as null | { message: string },
  exports: [] as unknown[],
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/workspace/w1/settings/audit", useRouter: () => ({ replace: mocks.replace }), useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ audit: { list: { setInfiniteData: mocks.setInfiniteData }, exports: { invalidate: vi.fn() } } }),
    audit: {
      list: { useInfiniteQuery: (input: unknown) => { mocks.listInputs.push(input); return mocks.list; } },
      newCount: { useQuery: (input: { since: string }) => { mocks.countInputs.push(input); return { data: { count: mocks.count } }; } },
      filterOptions: { useQuery: () => ({ data: { people: [{ id: person, label: "Ada Lovelace", status: "member" }, { id: "c000000000000000000000009", label: "Lee Left", status: "left" }], teams: [], actions: { members: ["MEMBER_ADDED", "POLICY_CHANGED"], decisions: ["DECISION_FINALIZED"], conversations: [], knowledge: [], work: [], integrations: [], security: [], data: [] } } }) },
      exports: { useQuery: () => ({ data: mocks.exports }) },
      export: { useMutation: () => ({ mutateAsync: mocks.exportAsync, isPending: false, error: mocks.exportError }) },
    },
  },
}));

import { AuditLogPage, atOrBefore } from "./AuditLogPage";

const time = new Date("2027-01-03T10:15:00.000Z").getTime();
const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  id: "b", source: "activity", at: new Date(time),
  actor: { id: person, label: "Ada Lovelace", role: null, roleNow: "MEMBER", teams: [{ id: "t1", handle: "architecture" }], guest: false, emailDomain: null, avatarKey: null },
  via: { kind: "APP", label: null }, area: "decisions", action: "DECISION_FINALIZED", sentence: "finalized Which database?",
  target: { type: "DECISION", id: "d1", label: "Which database?", href: "/workspace/w1/decisions/d1" },
  ...overrides,
});
const admin = entry({
  id: "a", source: "admin", at: new Date(time - 1000), action: "WEBHOOK_CREATED", area: "integrations", sentence: "added the webhook endpoint Deploys",
  actor: { ...entry().actor, role: "ADMIN" }, via: { kind: "API", label: "ci-bot" },
  target: { type: "WEBHOOK", id: "e1", label: "Deploys", href: null },
  details: { values: { url: "https://hooks.example.com", events: ["decision.finalized"] }, ip: "203.0.113.9", device: null },
});
const page = (entries: AuditEntry[], head = `${time}.b`): AuditPage => ({ entries, nextCursor: null, head });
const show = () => render(<AuditLogPage workspaceId="w1" />);

describe("the audit log", () => {
  beforeEach(() => {
    Object.assign(mocks, { search: "", count: 0, countInputs: [], listInputs: [], exportError: null, exports: [] });
    Object.assign(mocks.list, { data: { pages: [page([entry(), admin])] }, error: null, isLoading: false, hasNextPage: false });
    for (const mock of [mocks.replace, mocks.list.refetch, mocks.list.fetchNextPage, mocks.setInfiniteData, mocks.exportAsync]) mock.mockReset();
  });
  afterEach(() => cleanup());

  it("lists who, when, how and what, with the role at the time or now, and the item linked", () => {
    show();
    const table = screen.getByRole("table", { name: "Audit log, newest first" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["What happened", "When", "Role", "How", "Changes", "Actions"]);
    const [, finalized, webhook] = within(table).getAllByRole("row");
    expect(finalized!.textContent).toContain("Member now");
    expect(finalized!.textContent).toContain("Ada Lovelace finalized Which database?");
    expect(within(finalized!).getByRole("link", { name: "Which database?" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
    expect(webhook!.textContent).toContain("Admin");
    expect(webhook!.textContent).not.toContain("now");
    expect(webhook!.textContent).toContain("API · ci-bot");
    expect(within(webhook!).queryByRole("link")).toBeNull();
  });

  it("opens an entry's details: the person's teams, and an admin event's changed values, address and device", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "View details: Ada Lovelace added the webhook endpoint Deploys" }));
    const details = screen.getByRole("dialog");
    expect(details.textContent).toContain("Admin · @architecture");
    expect(details.textContent).toContain("Urlhttps://hooks.example.com");
    expect(details.textContent).toContain("IP address203.0.113.9");
    expect(details.textContent).toContain("DeviceNot recorded");
  });

  it("opens the item, or shows only that person, from a row's menu", async () => {
    show();
    const menu = await openRowMenu("Ada Lovelace finalized Which database?");
    expect(within(menu).getByRole("menuitem", { name: "Open item" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await chooseRowAction("Ada Lovelace added the webhook endpoint Deploys", "Show only this person");
    await waitFor(() => expect(mocks.replace).toHaveBeenLastCalledWith(`/workspace/w1/settings/audit?people=${person}`, { scroll: false }));
  });

  it("names guests with where they are from, people who left, and the system", () => {
    mocks.list.data = { pages: [page([
      entry({ id: "3", actor: { ...entry().actor, label: "Gus", roleNow: "GUEST", guest: true, emailDomain: "partner.example", teams: [] } }),
      entry({ id: "2", actor: { ...entry().actor, label: "Lee", roleNow: null, teams: [] } }),
      entry({ id: "1", actor: { ...entry().actor, id: null, label: "Commons", roleNow: null, teams: [] }, via: { kind: "SYSTEM", label: null } }),
    ], `${time}.9`)] };
    show();
    const rows = screen.getAllByRole("row").slice(1).map((row) => row.textContent);
    expect(rows[0]).toContain("Guest");
    expect(rows[1]).toContain("No longer a member");
    expect(rows[2]).not.toContain("No longer a member");
    expect(rows[2]).toContain("System");
    fireEvent.click(screen.getAllByRole("button", { name: /^View details: Gus/ })[0]!);
    expect(screen.getByRole("dialog").textContent).toContain("Guest now · partner.example");
  });

  it("keeps new entries out of the list until asked, then shows and announces them (FR-31)", async () => {
    const { rerender } = show();
    expect(mocks.countInputs.at(-1)!.since).toBe(`${time}.b`);
    expect(screen.queryByRole("button", { name: /new event/ })).toBeNull();

    // A refetch brings a newer row: it waits.
    const newer = entry({ id: "c", at: new Date(time + 5000), sentence: "finalized Which queue?", target: { type: "DECISION", id: "d2", label: "Which queue?", href: null } });
    mocks.count = 1;
    mocks.list.data = { pages: [page([newer, entry(), admin], `${time + 5000}.c`)] };
    rerender(<AuditLogPage workspaceId="w1" />);
    const notice = screen.getByRole("button", { name: "1 new event" });
    expect(notice.closest("[aria-live=polite]")).toBeTruthy();
    expect(screen.queryByText(/Which queue/)).toBeNull();

    mocks.list.refetch.mockImplementation(async () => { mocks.count = 0; return { data: mocks.list.data, error: null }; });
    await act(async () => { fireEvent.click(notice); });
    expect(mocks.setInfiniteData).toHaveBeenCalled();
    expect(screen.getAllByRole("row")[1]!.textContent).toContain("Which queue?");
    expect(mocks.countInputs.at(-1)!.since).toBe(`${time + 5000}.c`);
    expect(screen.getByText("1 new event shown.").closest("[aria-live=polite]")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Audit log entries" }));
  });

  it("orders entries of one moment by id", () => {
    expect(atOrBefore({ at: new Date(5), id: "b" }, "5.b")).toBe(true);
    expect(atOrBefore({ at: new Date(5), id: "c" }, "5.b")).toBe(false);
    expect(atOrBefore({ at: new Date(4), id: "z" }, "5.b")).toBe(true);
    expect(atOrBefore({ at: new Date(6), id: "a" }, "5.")).toBe(false);
  });

  it("puts every filter in the address and asks the server for it", async () => {
    mocks.search = "area=members&action=POLICY_CHANGED";
    show();
    expect(mocks.listInputs.at(-1)).toEqual({ workspaceId: "w1", filters: { area: "members", actions: ["POLICY_CHANGED"] } });
    fireEvent.click(screen.getByRole("button", { name: "People filter: Anyone" }));
    expect(screen.getByRole("option", { name: /Lee Left/ }).textContent).toContain("Left");
    fireEvent.click(screen.getByRole("option", { name: "Ada Lovelace" }));
    expect(mocks.replace).toHaveBeenLastCalledWith(`/workspace/w1/settings/audit?people=${person}&area=members&action=POLICY_CHANGED`, { scroll: false });
    // Only the area's actions are offered, and another area drops them.
    fireEvent.click(screen.getByRole("button", { name: "Action filter: Policy changed" }));
    expect(screen.queryByRole("option", { name: "Decision finalized" })).toBeNull();
    fireEvent.mouseDown(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Area filter: Members and access" }));
    fireEvent.click(screen.getByRole("option", { name: "Decisions" }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/w1/settings/audit?area=decisions", { scroll: false });
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter by item" }), { target: { value: "database" } });
    await waitFor(() => expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/w1/settings/audit?area=members&action=POLICY_CHANGED&item=database", { scroll: false }));
    fireEvent.click(screen.getByRole("button", { name: "Clear 2 filters" }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/w1/settings/audit", { scroll: false });
  });

  it("says when nothing matches, when access is gone and when loading failed", () => {
    mocks.search = "via=SCIM";
    mocks.list.data = { pages: [page([], `${time}.`)] };
    show();
    expect(screen.getByText("Nothing matches these filters.")).toBeTruthy();
    cleanup();
    mocks.list.data = undefined;
    mocks.list.error = { data: { code: "FORBIDDEN" } };
    show();
    expect(screen.getByText("You don't have access to this page.")).toBeTruthy();
    cleanup();
    mocks.list.error = { data: { code: "INTERNAL_SERVER_ERROR" } };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.list.refetch).toHaveBeenCalled();
  });

  it("exports what the filters match, now or in the background (FR-29)", async () => {
    mocks.search = "via=API";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    mocks.exportAsync.mockResolvedValueOnce({ download: { url: "/api/workspaces/w1/audit?t=x", rows: 1200 } }).mockResolvedValueOnce({ exportId: "x1" });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: /^CSV/ })); });
    expect(mocks.exportAsync).toHaveBeenCalledWith({ workspaceId: "w1", filters: { via: ["API"] }, format: "csv" });
    expect(click).toHaveBeenCalledOnce();
    expect(screen.getByText("Downloading 1,200 entries.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: /^JSON Lines/ })); });
    expect(click).toHaveBeenCalledOnce();
    expect(screen.getByText(/You'll get a notification when it's ready\./)).toBeTruthy();
  });

  it("shows why an export was refused, and the large exports with their state", () => {
    mocks.exportError = { message: "An export this large needs file storage, which isn't set up on this server." };
    mocks.exports = [
      { id: "x2", kind: "AUDIT", status: "BUILDING", requestedBy: { id: "u", label: "Amy" }, createdAt: new Date(time) },
      { id: "x1", kind: "AUDIT", status: "READY", requestedBy: { id: "u", label: "Amy" }, createdAt: new Date(time) },
    ];
    show();
    expect(screen.getByRole("alert").textContent).toContain("needs file storage");
    const large = screen.getByRole("region", { name: "Large exports" });
    expect(within(large).getByText("Being prepared")).toBeTruthy();
    expect(within(large).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/api/exports/x1"]);
  });
});
