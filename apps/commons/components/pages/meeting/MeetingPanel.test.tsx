import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";

import type { ActionItem, MeetingItems } from "@repo/validators/meeting";
import type { PageMeta } from "@repo/validators/page";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

// The meeting panel and its header button (knowledge FRD, F14; FR-65 to FR-68).

const mocks = vi.hoisted(() => ({
  items: null as unknown,
  propose: vi.fn(),
  setFollowUp: vi.fn(),
  done: vi.fn(),
}));

vi.mock("./useMeeting", () => ({
  useMeetingItems: () => ({ data: mocks.items, isLoading: false, error: null, isFetching: false, refetch: vi.fn() }),
  useMeetingActions: () => ({
    propose: { mutate: mocks.propose, reset: vi.fn(), isPending: false, error: null },
    setFollowUp: { mutate: mocks.setFollowUp, isPending: false, error: null, variables: undefined },
  }),
  useTaskDone: () => ({ mutate: mocks.done, isPending: false, error: null, variables: undefined }),
  meetingError: (error: unknown, fallback: string) => (error ? fallback : null),
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform" } }) }));
// Converting to tasks (H5 row 4) has its own tests (components/work/delivery).
vi.mock("@/components/work/delivery/ConvertToTask", () => ({ ConvertToTask: () => null }));
vi.mock("@/components/work/delivery/useDelivery", () => ({ useDeliveryActions: () => ({ convertActionItems: { mutate: vi.fn(), isPending: false, error: null } }), deliveryError: () => null }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { useUtils: () => ({ task: { mine: { invalidate: vi.fn() } } }) } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { PagePanelContext, type PagePanel } from "@/components/pages/SidePanel";

import { FromTheseNotesButton } from "./FromTheseNotesButton";
import { MeetingPanel } from "./MeetingPanel";

const viewer = { canRead: true, canComment: true, canEdit: true, canManage: false, canTrash: true, canVerify: false };
const page = (overrides: Partial<PageMeta> = {}): PageMeta => ({
  id: "cpage00000000000000000001", workspaceId: "cws0000000000000000000001", kind: "DOC", title: "Meeting notes", icon: null, access: "WORKSPACE",
  parentId: null, databaseId: null, isTemplate: false, fromTemplate: "meeting-notes", createdBy: { id: "u1", label: "Ada" }, owner: null, editors: [],
  createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 3, breadcrumbs: [], viewer,
  verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...overrides,
});

const action = (overrides: Partial<ActionItem> = {}): ActionItem => ({
  id: "ctask000000000000000000001", pageId: "cpage00000000000000000001", pageTitle: "Meeting notes", workspaceId: "cws0000000000000000000001",
  blockId: "t1", text: "@Sam book the venue", assignee: { id: "u2", label: "Sam", member: true }, dueOn: null, checked: false, checkedAt: null,
  decision: null, can: { tick: true }, ...overrides,
});

const items = (overrides: Partial<MeetingItems> = {}): MeetingItems => ({
  decisionLines: [
    { blockId: "b1", question: "Book the hall", source: "prefix", proposedDecisionId: null },
    { blockId: "b2", question: "Hire two designers", source: "block", proposedDecisionId: null },
    { blockId: "b3", question: "Weekly demos", source: "prefix", proposedDecisionId: "cdec0000000000000000000001" },
  ],
  actionItems: [action(), action({ id: "ctask000000000000000000002", blockId: "t2", text: "Write the brief", assignee: null })],
  attendees: [{ id: "u2", label: "Sam" }, { id: "u3", label: "Lee" }],
  decisions: [{ id: "cdec0000000000000000000001", question: "Weekly demos", status: "PROPOSED" }],
  ...overrides,
});

const wrap = (node: React.ReactNode) => render(<ChakraProvider value={uiSystem}>{node}</ChakraProvider>);

describe("MeetingPanel", () => {
  beforeEach(() => {
    mocks.items = items();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("lists decision lines with Propose, the proposed one linked, and proposes all open lines once with one key", async () => {
    wrap(<MeetingPanel page={page()} open onClose={() => undefined} />);
    const lines = screen.getByRole("table", { name: "Decision lines" });
    expect(within(lines).getAllByRole("rowheader")).toHaveLength(3);
    const menu = within(await openRowMenu("Weekly demos"));
    expect(menu.getByRole("menuitem", { name: "Open decision" }).getAttribute("href")).toBe("/workspace/cws0000000000000000000001/decisions/cdec0000000000000000000001");
    expect(menu.queryByRole("menuitem", { name: "Propose" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Propose all (2)" }));
    expect(mocks.propose).toHaveBeenCalledTimes(1);
    const [input] = mocks.propose.mock.calls[0]!;
    expect(input).toMatchObject({ pageId: "cpage00000000000000000001", blockIds: ["b1", "b2"], reviewerIds: [] });
    expect(input.idempotencyKey.length).toBeGreaterThanOrEqual(8);
  });

  it("asks the attendees to review when the box is ticked", async () => {
    wrap(<MeetingPanel page={page()} open onClose={() => undefined} />);
    expect(screen.getByText("Sam, Lee")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ask attendees to review" }));
    await chooseRowAction("Book the hall", "Propose");
    const dialog = await screen.findByRole("dialog", { name: "Propose this decision?" });
    expect((within(dialog).getByRole("checkbox", { name: "Ask Sam, Lee to review" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose" }));
    expect(mocks.propose.mock.calls[0]![0]).toMatchObject({ blockIds: ["b1"], reviewerIds: ["u2", "u3"] });
  });

  it("shows action items with owner or No owner, Done, and Follow-up for a decision from this page", async () => {
    wrap(<MeetingPanel page={page()} open onClose={() => undefined} />);
    const list = screen.getByRole("table", { name: "Action items" });
    expect(within(list).getByText("Sam")).toBeTruthy();
    expect(within(list).getByText("No owner")).toBeTruthy();
    fireEvent.click(within(list).getByRole("checkbox", { name: "Done: Write the brief" }));
    expect(mocks.done.mock.calls[0]![0]).toEqual({ taskId: "ctask000000000000000000002", done: true });
    await chooseRowAction("@Sam book the venue", "Change follow-up");
    const dialog = await screen.findByRole("dialog", { name: "Change follow-up" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Follow-up for" }), { target: { value: "cdec0000000000000000000001" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(mocks.setFollowUp.mock.calls[0]![0]).toEqual({ pageId: "cpage00000000000000000001", blockId: "t1", decisionId: "cdec0000000000000000000001" });
  });

  it("readers see the follow-up as a link and cannot change it; a former member reads Former owner", async () => {
    mocks.items = items({ actionItems: [action({ decision: { id: "cdec0000000000000000000001", question: "Weekly demos", status: "DECIDED" }, assignee: { id: "u9", label: "Kim", member: false }, can: { tick: false } })] });
    wrap(<MeetingPanel page={page({ viewer: { ...viewer, canEdit: false } })} open onClose={() => undefined} />);
    const menu = within(await openRowMenu("@Sam book the venue"));
    expect(menu.queryByRole("menuitem", { name: "Change follow-up" })).toBeNull();
    expect(menu.getByRole("menuitem", { name: "Open decision" }).getAttribute("href")).toContain("/decisions/cdec0000000000000000000001");
    expect(screen.getByText("Former owner")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Done: @Sam book the venue" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("warns that a proposal from a private page is visible to the workspace", () => {
    wrap(<MeetingPanel page={page({ access: "PRIVATE" })} open onClose={() => undefined} />);
    expect(screen.getByText("This decision and the quote will be visible to everyone in Platform.")).toBeTruthy();
  });

  it("says how to start when nothing is found, and renders nothing when closed", () => {
    mocks.items = items({ decisionLines: [], actionItems: [] });
    const { rerender } = wrap(<MeetingPanel page={page()} open onClose={() => undefined} />);
    expect(screen.getByText(/No decision lines or action items found/)).toBeTruthy();
    rerender(<ChakraProvider value={uiSystem}><MeetingPanel page={page()} open={false} onClose={() => undefined} /></ChakraProvider>);
    expect(screen.queryByText(/No decision lines/)).toBeNull();
  });
});

describe("FromTheseNotesButton", () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  const withPanel = (panel: PagePanel | null, ui: React.ReactNode) => <PagePanelContext.Provider value={{ panel, open: vi.fn(), close: vi.fn() }}>{ui}</PagePanelContext.Provider>;

  it("shows with the count of open lines and items, and opens the panel", () => {
    mocks.items = items();
    const onOpen = vi.fn();
    render(withPanel(null, <FromTheseNotesButton page={page()} onOpen={onOpen} />));
    const button = screen.getByRole("button", { name: /From these notes/ });
    expect(button.textContent).toContain("4");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalled();
  });

  it("hides on pages without decision lines or action items", () => {
    mocks.items = items({ decisionLines: [], actionItems: [] });
    render(withPanel(null, <FromTheseNotesButton page={page()} onOpen={vi.fn()} />));
    expect(screen.queryByRole("button", { name: /From these notes/ })).toBeNull();
  });
});
