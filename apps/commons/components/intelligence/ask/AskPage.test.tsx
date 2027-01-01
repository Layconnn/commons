import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AskAnswer as AskAnswerValue, DecisionCardView } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  params: "",
  replace: vi.fn(),
  ask: vi.fn(),
  aiState: "ready" as string,
  records: new Map<string, unknown>(),
  recordErrors: new Map<string, unknown>(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
  usePathname: () => "/workspace/c000000000000000000000001/ask",
  useSearchParams: () => new URLSearchParams(mocks.params),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    ask: { ask: { useMutation: () => ({ mutateAsync: mocks.ask, isPending: false }) } },
    decision: {
      getById: {
        useQuery: (input: { decisionId: string }) => ({ data: mocks.records.get(input.decisionId), error: mocks.recordErrors.get(input.decisionId) ?? null }),
      },
    },
  },
}));
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: { state: mocks.aiState, workspaceName: "Platform" } }) }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform" } }) }));
// The shared AI components belong to row 2; here they show what they were given.
vi.mock("@/components/intelligence/AiAvailability", () => ({
  AiAvailability: ({ children }: { children: React.ReactNode }) => (mocks.aiState === "ready" ? <>{children}</> : <p>AI is off in Platform.</p>),
}));
vi.mock("@/components/intelligence/CitedText", () => ({ CitedText: ({ value }: { value: { text: string; cites: number[] } }) => <p>{value.text} [{value.cites.join(",")}]</p> }));
vi.mock("@/components/intelligence/SourceList", () => ({ SourceList: ({ sources, skippedPrivate }: { sources: unknown[]; skippedPrivate?: number }) => <p>{sources.length} sources, {skippedPrivate ?? 0} private</p> }));
vi.mock("@/components/intelligence/DecisionCard", () => ({ DecisionCard: ({ card }: { card: DecisionCardView }) => <p>Card: {card.question} · {card.status}{card.replacedBy ? ` · replaced by ${card.replacedBy.question}` : ""}</p> }));
vi.mock("@/components/intelligence/AiLabel", () => ({ AiLabel: ({ text }: { text?: string }) => <p>{text}</p> }));
vi.mock("@/components/intelligence/AiFeedback", () => ({ AiFeedback: ({ usageId }: { usageId: string | null }) => <p>Feedback for {usageId}</p> }));

import { AskPage } from "./AskPage";
import { AskAnswer, liveCard } from "./AskAnswer";
import { askSessionKey } from "./askSession";

// Ask the workspace (H6 FRD, F4, FR-25 to FR-31): asking, the answer with
// citations, cards and sources, follow-ups, not found, the session thread,
// scopes from the address, and the server's refusals.

const ws = "c000000000000000000000001";
const decisionId = "c000000000000000000000002";
const pageId = "c000000000000000000000003";

const card = (overrides: Partial<DecisionCardView> = {}): DecisionCardView => ({
  id: decisionId, number: 7, question: "Use Postgres for search", type: "GENERAL", status: "PROPOSED", owner: "Ada Lovelace",
  decidedAt: null, reason: "One database to run", dissentCount: 1, replacedBy: null, aiAssisted: false, href: `/workspace/${ws}/decisions/${decisionId}`, ...overrides,
});

const answer = (overrides: Partial<AskAnswerValue> = {}): AskAnswerValue => ({
  status: "ANSWERED",
  paragraphs: [{ text: "Ada proposed Postgres full-text search.", cites: [1] }, { text: "It is not decided yet.", cites: [1, 2] }],
  followUps: ["Who decided this?"],
  cards: [card()],
  sources: [
    { n: 1, type: "decision", title: "Decision 7: Use Postgres for search", place: "General · Proposed", date: "2026-12-03", href: `/workspace/${ws}/decisions/${decisionId}`, author: "Ada Lovelace" },
    { n: 2, type: "discussion", title: "Search", place: "Discussion", date: "2026-12-01", href: `/workspace/${ws}/discussions/d1`, author: "Sam" },
  ],
  skippedPrivate: 0, usageId: "41", cached: false, ...overrides,
});

const field = () => screen.getByRole("textbox", { name: "Ask about decisions, discussions, channels and pages in Platform" });
const ask = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
};

beforeEach(() => {
  mocks.params = "";
  mocks.aiState = "ready";
  mocks.replace.mockReset();
  mocks.ask.mockReset().mockResolvedValue(answer());
  mocks.records.clear();
  mocks.recordErrors.clear();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe("AskPage", () => {
  it("asks on Enter and shows the answer with citations, cards, sources, follow-ups, label and feedback", async () => {
    render(<AskPage workspaceId={ws} />);
    expect(screen.getByRole("heading", { level: 1, name: "Ask" })).toBeTruthy();
    expect(screen.getByText("What would you like to know?")).toBeTruthy();
    expect(screen.getByText("Workspace · Platform")).toBeTruthy();
    await ask("  What did we decide about search? ");
    expect(mocks.ask).toHaveBeenCalledWith({ workspaceId: ws, question: "What did we decide about search?" });
    const thread = screen.getByRole("list", { name: "Questions and answers" });
    expect(within(thread).getByRole("heading", { level: 2, name: "What did we decide about search?" })).toBeTruthy();
    expect(within(thread).getByText("Ada proposed Postgres full-text search. [1]")).toBeTruthy();
    expect(within(thread).getByText("It is not decided yet. [1,2]")).toBeTruthy();
    expect(within(thread).getByRole("heading", { level: 3, name: "Decision cited" })).toBeTruthy();
    expect(within(thread).getByText("Card: Use Postgres for search · PROPOSED")).toBeTruthy();
    expect(within(thread).getAllByText("2 sources, 0 private").length).toBeGreaterThanOrEqual(1);
    expect(within(thread).getByText("AI answer. Check the sources.")).toBeTruthy();
    expect(within(thread).getByText("Feedback for 41")).toBeTruthy();
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Answer ready, 2 sources");
    // The field empties for the next question.
    expect((field() as HTMLTextAreaElement).value).toBe("");
  });

  it("asks a follow-up in the same scope, newest last, and keeps the thread for this tab until Clear (FR-31)", async () => {
    render(<AskPage workspaceId={ws} />);
    await ask("What did we decide about search?");
    mocks.ask.mockResolvedValueOnce(answer({ paragraphs: [{ text: "Ada owns it.", cites: [1] }], followUps: [] }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Who decided this?" })); });
    expect(mocks.ask).toHaveBeenLastCalledWith({ workspaceId: ws, question: "Who decided this?" });
    const questions = within(screen.getByRole("list", { name: "Questions and answers" })).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(questions).toEqual(["What did we decide about search?", "Who decided this?"]);
    const saved = JSON.parse(window.sessionStorage.getItem(askSessionKey(ws)) ?? "[]");
    expect(saved.map((item: { question: string }) => item.question)).toEqual(questions);
    cleanup();
    // A reload of this tab shows the thread again.
    render(<AskPage workspaceId={ws} />);
    await waitFor(() => expect(screen.getByRole("list", { name: "Questions and answers" })).toBeTruthy());
    expect(within(screen.getByRole("list", { name: "Questions and answers" })).getAllByRole("heading", { level: 2 })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("list", { name: "Questions and answers" })).toBeNull();
    expect(window.sessionStorage.getItem(askSessionKey(ws))).toBeNull();
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Cleared the questions and answers of this tab.");
  });

  it("shows not found with Search instead and Ask the team (FR-29, FR-30)", async () => {
    mocks.ask.mockResolvedValueOnce(answer({ status: "NOT_FOUND", paragraphs: [], followUps: [], cards: [], sources: [], skippedPrivate: 2 }));
    render(<AskPage workspaceId={ws} />);
    await ask("Who owns billing?");
    const thread = screen.getByRole("list", { name: "Questions and answers" });
    expect(within(thread).getByText("Commons doesn't have a record of that yet.")).toBeTruthy();
    expect(within(thread).getByText("AI can't read private channels, direct messages or private pages on this server.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search instead" }).getAttribute("href")).toBe("/search?q=Who%20owns%20billing%3F");
    expect(screen.getByRole("link", { name: "Ask the team" }).getAttribute("href")).toBe(`/workspace/${ws}/discussions?title=Who%20owns%20billing%3F#new-discussion`);
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Commons doesn't have a record of that yet.");
  });

  it("shows the server's refusal and keeps the question (FR-1, FR-30)", async () => {
    mocks.ask.mockRejectedValueOnce(new Error("You've used today's 40 AI requests. They reset at 00:00 in your time zone."));
    render(<AskPage workspaceId={ws} />);
    await ask("What did we decide?");
    expect(screen.getByRole("alert").textContent).toBe("You've used today's 40 AI requests. They reset at 00:00 in your time zone.");
    expect((field() as HTMLTextAreaElement).value).toBe("What did we decide?");
    expect(screen.queryByRole("list", { name: "Questions and answers" })).toBeNull();
  });

  it("refuses a question under 3 characters without asking", async () => {
    render(<AskPage workspaceId={ws} />);
    await ask("hi");
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Ask a question of at least 3 characters.");
  });

  it("takes the scope from the address, asks ?q= once, and the chip can be removed (FR-25, FR-26)", async () => {
    mocks.params = `q=Why+this+page%3F&scope=page:${pageId}&label=Search+design`;
    render(<AskPage workspaceId={ws} />);
    await waitFor(() => expect(mocks.ask).toHaveBeenCalledWith({ workspaceId: ws, question: "Why this page?", scope: { kind: "page", id: pageId } }));
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    // ?q= leaves the address so a reload does not ask again; the scope stays.
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${ws}/ask?scope=page%3A${pageId}&label=Search+design`, { scroll: false });
    await waitFor(() => expect(screen.getByText("About Search design")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Remove the scope Search design" }));
    expect(screen.getByText("Workspace · Platform")).toBeTruthy();
    await ask("And the workspace?");
    expect(mocks.ask).toHaveBeenLastCalledWith({ workspaceId: ws, question: "And the workspace?" });
  });

  it("shows the availability state instead of the field when AI is not ready (FR-1)", () => {
    mocks.aiState = "off";
    mocks.params = "q=What+did+we+decide%3F";
    render(<AskPage workspaceId={ws} />);
    expect(screen.getByText("AI is off in Platform.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(mocks.ask).not.toHaveBeenCalled();
  });
});

describe("AskAnswer decision cards, live (FR-15)", () => {
  it("shows a cited decision as the record says now", () => {
    mocks.records.set(decisionId, {
      question: "Use Postgres for search", status: "SUPERSEDED", number: 7, decidedAt: "2026-12-05T10:00:00.000Z", aiAssisted: false,
      owner: { label: "Ada Lovelace" }, replacementDecision: { id: "c000000000000000000000009", question: "Use a search service", status: "DECIDED" },
    });
    render(<AskAnswer workspaceId={ws} question="q" answer={answer()} />);
    const item = screen.getByText(/^Card:/).closest("li")!;
    expect(item.getAttribute("data-status")).toBe("SUPERSEDED");
    expect(item.textContent).toBe("Card: Use Postgres for search · SUPERSEDED · replaced by Use a search service");
  });

  it("drops a card whose decision is gone", () => {
    mocks.recordErrors.set(decisionId, { data: { code: "NOT_FOUND" } });
    render(<AskAnswer workspaceId={ws} question="q" answer={answer()} />);
    expect(screen.queryByText(/^Card:/)).toBeNull();
  });

  it("merges the record into the saved card", () => {
    const saved = card({ replacedBy: { id: "x", question: "Old", status: "DECIDED" } });
    expect(liveCard(saved, undefined)).toBe(saved);
    expect(liveCard(saved, { question: "Use Postgres", status: "DECIDED", decidedAt: "2026-12-05T10:00:00.000Z", owner: null })).toMatchObject({
      question: "Use Postgres", status: "DECIDED", decidedAt: "2026-12-05T10:00:00.000Z", owner: "Ada Lovelace", replacedBy: null, number: 7,
    });
  });

  it("labels a partial answer and a saved one", () => {
    render(<AskAnswer workspaceId={ws} question="q" answer={answer({ status: "PARTIAL", cached: true, cards: [], followUps: [] })} />);
    expect(screen.getByText("The record answers part of this question.")).toBeTruthy();
    expect(screen.getByText("Saved answer")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Decisions? cited/ })).toBeNull();
  });
});
