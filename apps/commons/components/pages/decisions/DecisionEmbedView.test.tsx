import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { EditorContent, useEditor } from "@tiptap/react";

import type { DecisionCard } from "@repo/validators/page";

type EmbedsInput = { pageId: string; decisionIds: string[] };
const mocks = vi.hoisted(() => ({
  embeds: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: { pageLink: { embeds: { useQuery: (input: EmbedsInput, options: { enabled: boolean }) => mocks.embeds(input, options) } } },
}));

import { schemaExtensions } from "@/lib/pages/schema";
import { DecisionChipView } from "./DecisionChipView";
import { DecisionEmbedView } from "./DecisionEmbedView";
import { decisionNodeViews } from "./node-views";

const workspaceId = "cwork000000000000000000001";
const pageId = "cpage000000000000000000001";
const decisionId = "cdeci000000000000000000001";

const card = (overrides: Partial<DecisionCard> = {}): DecisionCard => ({
  id: decisionId, state: "ok", type: "ADR", question: "Do we ship on Friday?", status: "DECIDED", outcome: "We ship on Friday at noon.",
  owner: { id: "cuser1", label: "Ada Lovelace" }, reviews: { approved: 2, requested: 3 }, revisitAt: new Date("2027-04-03T00:00:00.000Z"), supersededBy: null,
  ...overrides,
});

// The query answers with these cards for whatever ids are asked.
function answer(cards: DecisionCard[] | null, extra: Record<string, unknown> = {}) {
  mocks.embeds.mockImplementation((input: EmbedsInput, options: { enabled: boolean }) => ({
    data: options.enabled && cards ? cards.filter((item) => input.decisionIds.includes(item.id)) : undefined,
    error: null, refetch: mocks.refetch, ...extra,
  }));
}

describe("DecisionEmbedView", () => {
  beforeEach(() => { mocks.embeds.mockReset(); mocks.refetch.mockReset(); });
  afterEach(cleanup);

  it("shows the live record: type, question, status, outcome, owner, review progress and revisit date (FR-28)", () => {
    answer([card()]);
    render(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    const group = screen.getByRole("group", { name: "Decision: Do we ship on Friday?" });
    expect(group.textContent).toContain("ADR decision");
    expect(group.textContent).toContain("Decided");
    expect(screen.getByRole("link", { name: "Do we ship on Friday?" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/${decisionId}`);
    expect(group.textContent).toContain("Outcome: We ship on Friday at noon.");
    expect(group.textContent).toContain("Owner Ada Lovelace");
    expect(group.textContent).toContain("2 of 3 approved");
    expect(group.textContent).toContain("Revisit 3 Apr 2027");
    // One batched query for the page, asking for this decision.
    expect(mocks.embeds).toHaveBeenLastCalledWith({ pageId, decisionIds: [decisionId] }, expect.objectContaining({ enabled: true }));
  });

  it("links a superseded decision to its replacement", () => {
    answer([card({ status: "SUPERSEDED", outcome: null, supersededBy: { id: "cdeci000000000000000000002", question: "Ship on Thursdays instead?" } })]);
    render(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    expect(screen.getByText("Replaced")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ship on Thursdays instead?" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/cdeci000000000000000000002`);
    expect(screen.getByRole("group", { name: /Decision:/ }).textContent).toContain("Superseded by Ship on Thursdays instead?");
  });

  it("says when the decision was deleted, or the embed names none", () => {
    answer([{ ...card(), state: "deleted", question: null, status: null }]);
    const { rerender } = render(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    expect(screen.getByText("This decision was deleted")).toBeTruthy();
    rerender(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={null} />);
    expect(screen.getByText("This decision was deleted")).toBeTruthy();
  });

  it("shows a loading card, then offers a retry when loading fails", async () => {
    answer(null);
    const { rerender } = render(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    expect(screen.getByRole("group", { name: "Decision" }).getAttribute("aria-busy")).toBe("true");
    answer(null, { error: { data: { code: "INTERNAL_SERVER_ERROR" } } });
    rerender(<DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} selected />);
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    expect(mocks.refetch).toHaveBeenCalled();
  });
});

describe("DecisionChipView", () => {
  beforeEach(() => { mocks.embeds.mockReset(); });
  afterEach(cleanup);

  it("shows the status and question inline and opens the record (FR-29)", () => {
    answer([card({ status: "PROPOSED" })]);
    render(<DecisionChipView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    const chip = screen.getByRole("link", { name: "Decision, Proposal: Do we ship on Friday?" });
    expect(chip.getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/${decisionId}`);
  });

  it("falls back to a plain link without the page, and says when the decision was deleted", () => {
    render(<DecisionChipView workspaceId={workspaceId} decisionId={decisionId} />);
    expect(screen.getByRole("link", { name: "Decision" })).toBeTruthy();
    cleanup();
    answer([{ ...card(), state: "deleted" }]);
    render(<DecisionChipView workspaceId={workspaceId} pageId={pageId} decisionId={decisionId} />);
    expect(screen.getByText("This decision was deleted")).toBeTruthy();
  });
});

function Editor({ content }: { content: object }) {
  const editor = useEditor({
    immediatelyRender: true,
    editable: false,
    extensions: [...schemaExtensions, decisionNodeViews({ workspaceId, pageId, editable: false } as Parameters<typeof decisionNodeViews>[0])],
    content,
  });
  return <EditorContent editor={editor} />;
}

describe("decisionNodeViews", () => {
  beforeEach(() => { mocks.embeds.mockReset(); });
  afterEach(cleanup);

  it("renders embeds and chips inside the editor without declaring the nodes twice", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answer([card(), card({ id: "cdeci000000000000000000002", question: "Hire a designer?", status: "PROPOSED" })]);
    render(<Editor content={{
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "p1" }, content: [{ type: "text", text: "See " }, { type: "decisionChip", attrs: { decisionId: "cdeci000000000000000000002" } }] },
        { type: "decisionEmbed", attrs: { blockId: "e1", decisionId } },
      ],
    }} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Decision: Do we ship on Friday?" })).toBeTruthy());
    expect(screen.getByRole("link", { name: "Decision, Proposal: Hire a designer?" })).toBeTruthy();
    // Both cards came from one batched query for the page.
    expect(mocks.embeds).toHaveBeenLastCalledWith({ pageId, decisionIds: [decisionId, "cdeci000000000000000000002"] }, expect.anything());
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/Duplicate extension names/);
  });
});
