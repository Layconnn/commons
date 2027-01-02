import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { ChakraProvider } from "@chakra-ui/react";
import type { GuestView, SharedWithMeView } from "@repo/validators/enterprise";

// The guest screens (H7 FRD, F4; FR-20 to FR-26): labels, the Guests page,
// inviting, editing access, and a guest's own home and routes.

const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { message: string; data: { code: string } } });
const mocks = vi.hoisted(() => ({
  list: { data: undefined as unknown, error: null as unknown, isFetching: false, refetch: vi.fn() },
  shared: { data: undefined as unknown, error: null as unknown, isFetching: false, refetch: vi.fn() },
  targets: [] as unknown[],
  actions: {} as Record<string, unknown>,
  canPromote: true,
}));
vi.mock("@/components/two-step/NoTwoStep", () => ({ NoTwoStep: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/workspace/w1/shared" }));
vi.mock("@/hooks/useDebounced", () => ({ useDebounced: (value: string) => value }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => mocks.canPromote, canOpen: () => true }) }));
vi.mock("@/hooks/useGuests", () => ({
  useGuestList: () => mocks.list,
  useSharedWithMe: () => mocks.shared,
  useGrantTargets: (_workspaceId: string, query: string) => ({ data: (mocks.targets as Array<{ title: string }>).filter((target) => target.title.toLowerCase().includes(query.toLowerCase())), isLoading: false, error: null }),
  useGuestActions: () => mocks.actions,
}));

import { GuestLabel, MentionGuestLabel } from "@/components/common/GuestLabel";
import { Markdown } from "@/components/common/Markdown";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { GuestContext } from "./GuestContext";
import { GuestNavigation } from "./GuestNavigation";
import { GuestsPage, sharedSummary } from "./GuestsPage";
import { guestMayOpen } from "./guestRoutes";
import { endOfDay, daysAhead } from "./guestUI";
import { SharedWithMe } from "./SharedWithMe";

const grant = (id: string, title: string, kind: "CHANNEL" | "PAGE" | "DECISION" = "PAGE") => ({ id, kind, access: kind === "PAGE" ? "READ" as const : "PARTICIPATE" as const, grantedAt: new Date(), target: { id: `t-${id}`, title, href: "/x", available: true } });
const gus: GuestView = {
  userId: "u1", label: "Gus Partner", username: "gus", avatarKey: null, emailDomain: "partner.example", invitedBy: { id: "o", label: "Olu Owner" },
  grants: [grant("g1", "#launch", "CHANNEL"), grant("g2", "Brief")], expiresAt: null, lastActiveAt: null, joinedAt: new Date(),
};
const directory = (viewerIsGuest = false) => ({ workspaceId: "w1", viewerIsGuest, ids: new Set(["u1"]), usernames: new Set(["gus"]) });

beforeEach(() => {
  mocks.list = { data: { guests: [gus], pending: [] }, error: null, isFetching: false, refetch: vi.fn() };
  mocks.shared = { data: undefined, error: null, isFetching: false, refetch: vi.fn() };
  mocks.targets = [
    { kind: "CHANNEL", id: "c1", title: "design", subtitle: null, private: false },
    { kind: "PAGE", id: "p1", title: "Press kit", subtitle: null, private: true },
  ];
  mocks.actions = { invite: mutation(), revokeInvite: mutation(), addGrant: mutation(), removeGrant: mutation(), setExpiry: mutation(), promote: mutation(), remove: mutation() };
  mocks.canPromote = true;
});
afterEach(() => cleanup());

const page = () => <ChakraProvider value={uiSystem}><GuestsPage workspaceId="w1" /></ChakraProvider>;

const action = (name: string) => mocks.actions[name] as ReturnType<typeof mutation>;

describe("guest labels (FR-23)", () => {
  it("names a guest by id, by the query's own word, or by mention, and nobody else", () => {
    render(<GuestContext.Provider value={directory()}>
      <p data-testid="a">Gus<GuestLabel workspaceId="w1" member={{ id: "u1" }} /></p>
      <p data-testid="b">Ada<GuestLabel workspaceId="w1" member={{ id: "u2" }} /></p>
      <p data-testid="c">Elsewhere<GuestLabel workspaceId="w2" member={{ id: "u1" }} /></p>
      <p data-testid="d">Told<GuestLabel member={{ id: "u9", guest: true }} /></p>
      <p data-testid="e">@Gus<MentionGuestLabel username="Gus" /></p>
      <div data-testid="f"><Markdown text="Ask @gus or @ada" /></div>
    </GuestContext.Provider>);
    expect(["a", "b", "c", "d", "e"].map((key) => screen.getByTestId(key).textContent)).toEqual(["GusGuest", "Ada", "Elsewhere", "ToldGuest", "@GusGuest"]);
    expect(screen.getByTestId("f").textContent).toContain("@gusGuest or @ada");
  });
});

describe("where a guest may go (F4.2)", () => {
  it("allows their home and single items, and nothing else", () => {
    for (const path of ["/shared", "/c/abc", "/pages/abc", "/decisions/abc"]) expect(guestMayOpen(`/workspace/w1${path}`)).toBe(true);
    for (const path of ["", "/c/new", "/pages", "/pages/templates", "/decisions", "/decisions/graph", "/decisions/health", "/decisions/timeline", "/members", "/settings/guests", "/discussions/abc"]) expect(guestMayOpen(`/workspace/w1${path}`)).toBe(false);
  });
});

describe("GuestsPage (FR-26)", () => {
  it("lists guests with what they can open, and says so when there are none", () => {
    const { rerender } = render(page());
    const row = screen.getByRole("row", { name: /Gus Partner/ });
    for (const text of ["@gus", "partner.example", "Olu Owner", "#launch and Brief", "No end date", "Not yet"]) expect(within(row).getByText(text)).toBeTruthy();
    mocks.list = { ...mocks.list, data: { guests: [], pending: [] } };
    rerender(page());
    expect(screen.getByText("No guests. Invite someone from outside to one channel, page or decision.")).toBeTruthy();
  });

  it("invites with the chosen items, page access and end date, then shows the link to copy", () => {
    render(page());
    fireEvent.click(screen.getByRole("button", { name: "Invite a guest" }));
    const dialog = screen.getByRole("dialog", { name: "Invite a guest" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invite" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Enter their email address or Commons username.");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Email or username" }), { target: { value: "sam@partner.example" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invite" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose at least one channel, page or decision.");

    fireEvent.click(within(dialog).getByRole("button", { name: "Share design" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Share Press kit Private" }));
    expect(within(dialog).queryByRole("button", { name: "Share design" })).toBeNull();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Access to Press kit" }), { target: { value: "COMMENT" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "In 30 days" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invite" }));
    const [input, options] = action("invite").mutate.mock.calls[0]!;
    expect(input).toEqual({
      workspaceId: "w1", emailOrUsername: "sam@partner.example", expiresAt: endOfDay(daysAhead(30)),
      grants: [{ kind: "CHANNEL", targetId: "c1", access: "PARTICIPATE" }, { kind: "PAGE", targetId: "p1", access: "COMMENT" }],
    });
    act(() => options.onSuccess({ inviteId: "i", url: "https://commons.test/join/abc", emailed: false }));
    const ready = screen.getByRole("dialog", { name: "Invite ready" });
    expect(within(ready).getByText("Email isn't set up on this server. Copy the link and send it yourself.")).toBeTruthy();
    expect((within(ready).getByRole("textbox", { name: "Invite link" }) as HTMLInputElement).value).toBe("https://commons.test/join/abc");
  });

  it("shares and unshares one thing at a time", () => {
    render(page());
    fireEvent.click(screen.getByRole("button", { name: "Edit access: Gus Partner" }));
    const dialog = screen.getByRole("dialog", { name: "What Gus Partner can open" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Share design" }));
    expect(action("addGrant").mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", userId: "u1", grant: { kind: "CHANNEL", targetId: "c1", access: "PARTICIPATE" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Access to Brief" }), { target: { value: "COMMENT" } });
    expect(action("addGrant").mutate.mock.calls[1]![0].grant).toEqual({ kind: "PAGE", targetId: "t-g2", access: "COMMENT" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Unshare #launch" }));
    expect(action("removeGrant").mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", grantId: "g1" });
  });

  it("offers Make member only to people who can invite members, and confirms removing", async () => {
    mocks.canPromote = false;
    render(page());
    expect(within(await openRowMenu("Gus Partner")).queryByRole("menuitem", { name: "Make member" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await chooseRowAction("Gus Partner", "Remove");
    fireEvent.click(await screen.findByRole("button", { name: "Remove guest" }));
    expect(action("remove").mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", userId: "u1" });
  });

  it("summarises many items", () => {
    expect(sharedSummary({ grants: [] })).toBe("Nothing");
    expect(sharedSummary({ grants: ["A", "B", "C", "D"].map((title) => grant(title, title)) })).toBe("A, B and 2 more");
  });
});

describe("a guest's home (F4.2, F4.3)", () => {
  const view = (over: Partial<SharedWithMeView> = {}): SharedWithMeView => ({ workspace: { id: "w1", name: "Acme" }, channels: [{ id: "c1", name: "launch", unread: 2 }], pages: [{ id: "p1", title: "", icon: null, access: "COMMENT" }], decisions: [{ id: "d1", number: 3, question: "Which vendor?", status: "DECIDED" }], expiresAt: null, ...over });
  const show = (ui: React.ReactNode) => render(<ChakraProvider value={uiSystem}><GuestContext.Provider value={directory(true)}>{ui}</GuestContext.Provider></ChakraProvider>);

  it("lists what is shared by kind, each opening as usual", () => {
    mocks.shared = { ...mocks.shared, data: view() };
    show(<SharedWithMe workspaceId="w1" />);
    expect(screen.getByRole("heading", { level: 1, name: "Shared with you" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Channels" })).getByRole("link", { name: "launch" }).getAttribute("href")).toBe("/workspace/w1/c/c1");
    expect(screen.getByText("2 unread")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Pages" })).getByRole("row", { name: /Untitled/ }).textContent).toContain("Read and comment");
    expect(within(screen.getByRole("region", { name: "Decisions" })).getByRole("link", { name: "Which vendor?" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
  });

  it("says plainly when nothing is shared", () => {
    mocks.shared = { ...mocks.shared, data: view({ channels: [], pages: [], decisions: [] }) };
    show(<SharedWithMe workspaceId="w1" />);
    expect(screen.getByText("Nothing is shared with you here right now.")).toBeTruthy();
  });

  it("navigates only to the home and their channels", () => {
    mocks.shared = { ...mocks.shared, data: view() };
    show(<GuestNavigation workspaceId="w1" workspaceName="Acme" collapsed={false} />);
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/workspace/w1/shared", "/workspace/w1/c/c1"]);
    expect(screen.getByRole("link", { name: "Shared with you" }).getAttribute("aria-current")).toBe("page");
  });
});
