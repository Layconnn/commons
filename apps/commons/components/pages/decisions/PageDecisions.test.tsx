import { ChakraProvider } from "@chakra-ui/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render as renderPlain, screen, waitFor } from "@testing-library/react";

import type { BacklinkItem, DecisionCard, DecisionPages, PageDecisionItem, PageMeta } from "@repo/validators/page";

import { uiSystem } from "@/lib/ui-system";

const render = (view: ReactElement) => renderPlain(view, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

type Query<T> = { data?: T; error: null | { data: { code: string } }; isLoading: boolean; isFetching: boolean; refetch: () => void };
const mocks = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
  replace: vi.fn(),
  create: vi.fn(),
  decisionsFrom: { data: undefined, error: null, isLoading: false, isFetching: false, refetch: () => {} } as Query<unknown>,
  backlinks: { data: undefined, error: null, isLoading: false, isFetching: false, refetch: () => {} } as Query<unknown>,
  forDecision: { data: undefined, error: null, isLoading: false, isFetching: false, refetch: () => {} } as Query<unknown>,
}));

vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
  usePathname: () => "/workspace/cwork000000000000000000001/pages/cpage000000000000000000001",
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    pageLink: {
      decisionsFrom: { useQuery: () => mocks.decisionsFrom },
      backlinks: { useQuery: () => mocks.backlinks },
      forDecision: { useQuery: () => mocks.forDecision },
    },
  },
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Acme" } }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "cuser1" } }) }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => false }) }));
vi.mock("@/hooks/useSaved", () => ({ useSavedIds: () => ({ data: undefined }), useSetSaved: () => ({ mutate: vi.fn() }), isSaved: () => false }));
vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
// Decision checks (H6 row 6) have their own tests in components/intelligence/checks.
vi.mock("@/components/intelligence/checks/SimilarDecisions", () => ({ SimilarDecisionsForForm: () => null }));
vi.mock("@/components/intelligence/checks/DecisionChecks", () => ({ DecisionChecks: () => null }));
vi.mock("@/components/intelligence/checks/useDecisionCheck", () => ({
  useDecisionCheck: () => ({ run: async (_draft: unknown, submit: (check?: unknown) => unknown) => { await submit(undefined); }, checking: false, status: null, dialog: null }),
}));
vi.mock("@/hooks/useDecision", () => ({
  useDecisionActions: () => ({ create: { mutateAsync: mocks.create, isPending: false, error: null } }),
}));

import { Backlinks } from "./Backlinks";
import { DecisionPagesPanel } from "./DecisionPagesPanel";
import { PageDecisions } from "./PageDecisions";
import { ProposeDecisionAction } from "./ProposeDecisionAction";

const workspaceId = "cwork000000000000000000001";
const pageId = "cpage000000000000000000001";
const decisionId = "cdeci000000000000000000001";

function meta(overrides: Partial<PageMeta> = {}): PageMeta {
  return {
    id: pageId, workspaceId, kind: "DOC", title: "Launch plan", icon: null, access: "WORKSPACE", parentId: null, databaseId: null,
    isTemplate: false, fromTemplate: null, createdBy: { id: "cuser1", label: "Ada" }, owner: null, editors: [], createdAt: new Date(),
    lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 0, breadcrumbs: [],
    viewer: { canRead: true, canComment: true, canEdit: true, canManage: true, canTrash: true, canVerify: true },
    verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 },
    ...overrides,
  };
}

const card = (id: string, question: string, status: DecisionCard["status"], extra: Partial<DecisionCard> = {}): DecisionCard => ({
  id, state: "ok", type: "GENERAL", question, status, outcome: null, owner: { id: "cuser1", label: "Ada Lovelace" }, reviews: null, revisitAt: null, supersededBy: null, ...extra,
});

const answer = <T,>(data: T): Query<T> => ({ data, error: null, isLoading: false, isFetching: false, refetch: vi.fn() });

beforeEach(() => {
  mocks.search = "";
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.create.mockReset();
  mocks.decisionsFrom = answer<PageDecisionItem[]>([]);
  mocks.backlinks = answer<BacklinkItem[]>([]);
  mocks.forDecision = answer<DecisionPages>({ source: null, sourceHidden: false, mentionedIn: [] });
});
afterEach(cleanup);

describe("ProposeDecisionAction", () => {
  it("opens the proposal form over the page with the block and the selection (FR-30)", () => {
    render(<ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId="b1" quote="  We ship on Friday " isPrivate={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Propose decision" }));
    const href = mocks.push.mock.calls[0][0] as string;
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe(`/workspace/${workspaceId}/pages/${pageId}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ fromPage: pageId, block: "b1", quote: "We ship on Friday" });
  });

  it("is unavailable without a block or with more than 1,000 selected characters", () => {
    const { rerender } = render(<ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId={null} quote="Ship" isPrivate={false} />);
    const button = screen.getByRole("button", { name: "Propose decision" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Select text inside one block to propose a decision.");
    rerender(<ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId="b1" quote={"x".repeat(1001)} isPrivate={false} />);
    expect(button.title).toBe("Select up to 1,000 characters to propose a decision.");
  });

  it("from a block's handle, quotes the whole block cut to fit, closes the menu and warns on private pages", () => {
    const onDone = vi.fn();
    render(<ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId="b1" quote={"y".repeat(1200)} isPrivate onDone={onDone} role="menuitem" />);
    const item = screen.getByRole("menuitem", { name: "Propose decision" });
    expect(item.getAttribute("title")).toMatch(/visible to the workspace/);
    fireEvent.click(item);
    expect(onDone).toHaveBeenCalled();
    expect(new URL(mocks.push.mock.calls[0][0], "http://x").searchParams.get("quote")).toHaveLength(1000);
  });
});

describe("PageDecisions", () => {
  it("lists decisions from the page once each with status and owner, and counts the decided (FR-31)", () => {
    mocks.decisionsFrom = answer<PageDecisionItem[]>([
      { decision: card(decisionId, "Do we ship on Friday?", "DECIDED", { reviews: { approved: 1, requested: 2 } }), sourced: true, embedded: true },
      { decision: card("cdeci000000000000000000002", "Hire a designer?", "PROPOSED", { owner: null }), sourced: false, embedded: true },
    ]);
    render(<PageDecisions page={meta()} />);
    expect(screen.getByRole("heading", { name: "Decisions from this page" })).toBeTruthy();
    expect(screen.getByText("2 decisions · 1 decided")).toBeTruthy();
    const list = screen.getByRole("table", { name: "Decisions from this page" });
    expect(list.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(list.textContent).toContain("Proposed here");
    expect(list.textContent).toContain("Ada Lovelace");
    expect(list.textContent).toContain("1 of 2 approved");
    expect(list.textContent).toContain("Embedded");
    expect(list.textContent).toContain("No owner");
    expect(screen.getByRole("link", { name: "Do we ship on Friday?" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/${decisionId}`);
  });

  it("explains how to start when there are none, and stays out of templates and missing services", () => {
    const { unmount } = render(<PageDecisions page={meta()} />);
    expect(screen.getByText("No decisions yet. Select text and choose Propose decision.")).toBeTruthy();
    unmount();
    render(<PageDecisions page={meta({ isTemplate: true })} />);
    expect(screen.queryByRole("heading", { name: "Decisions from this page" })).toBeNull();
    cleanup();
    mocks.decisionsFrom = { data: undefined, error: { data: { code: "SERVICE_UNAVAILABLE" } }, isLoading: false, isFetching: false, refetch: vi.fn() };
    render(<PageDecisions page={meta()} />);
    expect(screen.queryByRole("heading", { name: "Decisions from this page" })).toBeNull();
  });

  it("opens the form from the address, proposes with the page source and stays on the page (F7, steps 2 and 3)", async () => {
    mocks.search = new URLSearchParams({ fromPage: pageId, block: "b1", quote: "We ship on Friday\nwith a launch note" }).toString();
    mocks.create.mockResolvedValue({ id: decisionId });
    render(<PageDecisions page={meta()} />);
    const dialog = screen.getByRole("dialog", { name: "Propose a decision" });
    expect(dialog.textContent).not.toContain("will be visible to everyone");
    const source = dialog.querySelector("figure")!;
    expect(source.textContent).toContain("From page Launch plan");
    expect(source.querySelector("blockquote")!.textContent).toBe("We ship on Friday\nwith a launch note");
    await waitFor(() => expect((screen.getByLabelText("Decision question") as HTMLInputElement).value).toBe("We ship on Friday"));
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ workspaceId, sourcePageId: pageId, sourcePageBlockId: "b1", sourceQuote: "We ship on Friday\nwith a launch note", question: "We ship on Friday" });
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("sourceDiscussionId");
    // The address loses the source and lands on the block; the decision record is not opened.
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${workspaceId}/pages/${pageId}#b-b1`, { scroll: false }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.getByText(/Proposal saved and embedded after the text/).getAttribute("role")).toBe("status");
  });

  it("warns on a private page, and ignores an address naming another page", () => {
    mocks.search = new URLSearchParams({ fromPage: pageId, block: "b1", quote: "Raise the floor" }).toString();
    render(<PageDecisions page={meta({ access: "PRIVATE" })} />);
    expect(screen.getByRole("note").textContent).toBe("This decision and the quote will be visible to everyone in Acme.");
    cleanup();
    mocks.search = new URLSearchParams({ fromPage: "cpage000000000000000000009", block: "b1", quote: "x" }).toString();
    render(<PageDecisions page={meta()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Backlinks", () => {
  it("lists linking pages with the linking block's text, landing on the block (FR-27)", () => {
    mocks.backlinks = answer<BacklinkItem[]>([
      { pageId: "cpage000000000000000000002", title: "Weekly sync", icon: "🗓️", snippet: "See the launch plan for dates", blockId: "p4" },
      { pageId: "cpage000000000000000000003", title: "", icon: null, snippet: "", blockId: "p1" },
    ]);
    render(<Backlinks page={meta()} />);
    expect(screen.getByRole("heading", { name: "Linked from · 2" })).toBeTruthy();
    const rows = screen.getByRole("table", { name: "Pages linking here" }).querySelectorAll("tbody tr");
    const links = [...rows].map((row) => row.querySelector("a")!);
    expect(links[0].getAttribute("href")).toBe(`/workspace/${workspaceId}/pages/cpage000000000000000000002#b-p4`);
    expect(links[0].textContent).toContain("Weekly sync");
    expect(rows[0].textContent).toContain("See the launch plan for dates");
    expect(links[1].textContent).toContain("Untitled");
  });

  it("explains how to link when nothing links here", () => {
    render(<Backlinks page={meta()} />);
    expect(screen.getByText("No pages link here yet. Type [[ in another page to link it.")).toBeTruthy();
  });
});

describe("DecisionPagesPanel", () => {
  it("shows the source page and the pages mentioning the decision (FR-32)", () => {
    mocks.forDecision = answer<DecisionPages>({
      source: { pageId, title: "Launch plan", icon: null, blockId: "b1" }, sourceHidden: false,
      mentionedIn: [{ pageId: "cpage000000000000000000002", title: "Weekly sync", icon: null, snippet: "Agreed in the sync", blockId: "e1" }],
    });
    render(<DecisionPagesPanel workspaceId={workspaceId} decisionId={decisionId} />);
    expect(screen.getByRole("heading", { name: "Pages · 2" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Launch plan" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/pages/${pageId}#b-b1`);
    expect(screen.getByRole("table", { name: "Pages mentioning this decision" }).textContent).toContain("Agreed in the sync");
  });

  it("says From a private page to everyone but its creator, and shows nothing when no page touches the decision", () => {
    mocks.forDecision = answer<DecisionPages>({ source: null, sourceHidden: true, mentionedIn: [] });
    const { unmount } = render(<DecisionPagesPanel workspaceId={workspaceId} decisionId={decisionId} />);
    expect(screen.getByText("From a private page")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    mocks.forDecision = answer<DecisionPages>({ source: null, sourceHidden: false, mentionedIn: [] });
    const { container } = render(<DecisionPagesPanel workspaceId={workspaceId} decisionId={decisionId} />);
    expect(container.innerHTML).toBe("");
  });
});
