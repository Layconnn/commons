import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useForm, useWatch } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DraftResult } from "@repo/validators/intelligence";

// Draft a decision on the client (H6 FRD, F5, FR-1, FR-33 to FR-35): the
// entry point and its AI states, the sheet with cited fields and "Not found",
// Use this draft opening the matching create flow, the form's prefill and
// banner, and the AI-assisted badge.

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  mutate: vi.fn(),
  aiState: { state: "ready", terms: "free", workspaceName: "Acme" } as Record<string, unknown> | undefined,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { useUtils: () => ({ client: { draft: { create: { mutate: mocks.mutate } } } }) } }));
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: mocks.aiState }) }));
vi.mock("@/components/intelligence/CitedText", () => ({
  CitedText: ({ value, as: Tag = "p" }: { value: { text: string; cites: number[] }; as?: "p" | "li" | "span" }) => <Tag>{value.text} [{value.cites.join(",")}]</Tag>,
}));
vi.mock("@/components/intelligence/SourceList", () => ({ SourceList: () => null }));
vi.mock("@/components/intelligence/AiFeedback", () => ({ AiFeedback: () => null }));

import { AiAssistedBadge } from "./AiAssistedBadge";
import { DraftBanner } from "./DraftBanner";
import { DraftDecisionAction } from "./DraftDecisionAction";
import { draftHref, readStoredDraft, resetDraftSheet, useDecisionDraft } from "./useDecisionDraft";

const W = "cworkspace00000000000001";
const D = "cdiscussion0000000000001";
const TOKEN = "eyJ1IjoiYWRhIn0.signature-of-the-draft-token";

const result = (overrides: Partial<DraftResult> = {}): DraftResult => ({
  draft: {
    question: { text: "Use Postgres for search?", cites: [1] },
    type: "GENERAL",
    outcome: { text: "Use PostgreSQL full-text search.", cites: [1, 2] },
    rationale: null,
    alternatives: [{ text: "Elasticsearch", cites: [2] }],
    followUps: [],
    openQuestions: [],
    disagreement: [{ who: { text: "Sam", cites: [3] }, why: { text: "Relevance will be worse.", cites: [3] } }],
  },
  fields: { alternatives: "- Elasticsearch", rationale: "### Disagreement\n- Sam: Relevance will be worse." },
  sources: [],
  sourceCount: 23,
  aiDraftToken: TOKEN,
  usageId: "7",
  cached: false,
  target: { kind: "discussion", discussionId: D },
  ...overrides,
});

beforeEach(() => {
  mocks.aiState = { state: "ready", terms: "free", workspaceName: "Acme" };
  window.sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); resetDraftSheet(); });

describe("DraftDecisionAction", () => {
  it("drafts from the discussion and shows every field with its citations, or Not found", async () => {
    let resolve: (value: DraftResult) => void = () => undefined;
    mocks.mutate.mockReturnValue(new Promise<DraftResult>((done) => { resolve = done; }));
    render(<DraftDecisionAction workspaceId={W} source={{ kind: "discussion", id: D }} variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a decision" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId: W, source: { kind: "discussion", id: D } });
    const sheet = screen.getByRole("dialog", { name: "Draft from this discussion" });
    expect(within(sheet).getByRole("status").textContent).toContain("Reading the discussion and its replies…");
    expect((within(sheet).getByRole("button", { name: "Use this draft" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { resolve(result()); });
    expect(within(sheet).getByText("Drafted with AI from 23 replies. Check every field before proposing.")).toBeTruthy();
    expect(within(sheet).getByText("Use Postgres for search? [1]")).toBeTruthy();
    expect(within(sheet).getByText("Use PostgreSQL full-text search. [1,2]")).toBeTruthy();
    expect(within(within(sheet).getByRole("list", { name: "Alternatives" })).getByText("Elasticsearch [2]")).toBeTruthy();
    expect(within(sheet).getByRole("list", { name: "Disagreement" }).textContent).toBe("Sam: Relevance will be worse. [3]");
    // Rationale, follow-ups and open questions are not supported by the record.
    expect(within(sheet).getAllByText("Not found in the discussion")).toHaveLength(3);
    expect(within(sheet).getByText("General")).toBeTruthy();
  });

  it("Use this draft keeps the draft for this tab and opens the discussion's form", async () => {
    mocks.mutate.mockResolvedValue(result());
    render(<DraftDecisionAction workspaceId={W} source={{ kind: "discussion", id: D }} variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a decision" }));
    const use = await screen.findByRole("button", { name: "Use this draft" });
    await waitFor(() => expect((use as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(use);
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/discussions/${D}?draft=${encodeURIComponent(TOKEN)}`, { scroll: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readStoredDraft(TOKEN)).toMatchObject({ workspaceId: W, question: "Use Postgres for search?", outcome: "Use PostgreSQL full-text search.", type: "GENERAL", sourceCount: 23, fields: result().fields });
  });

  it("says when nothing could be drafted, and Discard closes the sheet", async () => {
    mocks.mutate.mockResolvedValue(result({ draft: { ...result().draft, question: null, outcome: null, alternatives: [], disagreement: [] }, fields: {} }));
    render(<DraftDecisionAction workspaceId={W} source={{ kind: "page", id: "cpage00000000000000001" }} variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a decision" }));
    expect(await screen.findByText(/couldn't find a decision to draft here yet/)).toBeTruthy();
    expect(screen.getAllByText("Not found on the page")).toHaveLength(7);
    expect((screen.getByRole("button", { name: "Use this draft" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the server's refusal and tries again", async () => {
    mocks.mutate.mockRejectedValueOnce({ message: "AI can't read private channels, direct messages or private pages on this server.", data: { code: "FORBIDDEN" } });
    mocks.mutate.mockRejectedValueOnce({ message: "secret internals", data: { code: "INTERNAL_SERVER_ERROR" } });
    render(<DraftDecisionAction workspaceId={W} source={{ kind: "message", id: "cmessage0000000000000000001" }} variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a decision" }));
    expect((await screen.findByRole("alert")).textContent).toBe("AI can't read private channels, direct messages or private pages on this server.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("AI couldn't draft this. Try again."));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
  });

  it("shows the one AI state instead when AI isn't ready, and nothing when AI features are hidden", () => {
    mocks.aiState = { state: "off", terms: "free", workspaceName: "Acme" };
    const { rerender } = render(<DraftDecisionAction workspaceId={W} source={{ kind: "discussion", id: D }} variant="button" />);
    expect((screen.getByRole("button", { name: "Draft a decision" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("AI is off in Acme.")).toBeTruthy();
    mocks.aiState = { state: "hidden", terms: "free", workspaceName: "Acme" };
    rerender(<DraftDecisionAction workspaceId={W} source={{ kind: "discussion", id: D }} variant="button" />);
    expect(screen.queryByRole("button", { name: "Draft a decision" })).toBeNull();
  });

  it("a selection sends its blocks from the formatting bar", () => {
    mocks.mutate.mockReturnValue(new Promise(() => undefined));
    render(<DraftDecisionAction workspaceId={W} source={{ kind: "selection", id: "cpage00000000000000001", blockIds: ["b1", "b2"] }} variant="button" />);
    fireEvent.click(screen.getByRole("button", { name: "Draft a decision" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId: W, source: { kind: "selection", id: "cpage00000000000000001", blockIds: ["b1", "b2"] } });
    expect(screen.getByRole("dialog", { name: "Draft from the selection" })).toBeTruthy();
  });
});

describe("draftHref", () => {
  it("opens the promote dialog for a message and the propose dialog for a page", () => {
    expect(draftHref(W, { kind: "message", conversationId: "cconv1", messageId: "cmsg1" }, "t.k")).toBe(`/workspace/${W}/c/cconv1?fromMessage=cmsg1&draft=t.k`);
    expect(draftHref(W, { kind: "page", pageId: "cpage1", blockId: "b1", quote: "Use Postgres" }, "t.k")).toBe(`/workspace/${W}/pages/cpage1?fromPage=cpage1&block=b1&quote=Use+Postgres&draft=t.k`);
  });
});

function PrefilledForm({ draft }: { draft: string | null }) {
  const form = useForm({ defaultValues: { question: "From the quote", outcome: "", type: "GENERAL" as const, fields: { motivation: "typed" } as Record<string, string>, matrix: null } });
  const onPrefill = vi.fn();
  const params = { get: (key: string) => (key === "draft" ? draft : null) };
  const value = useDecisionDraft(params, form as never, onPrefill, W);
  const values = useWatch({ control: form.control });
  return <div>
    <DraftBanner draftToken={value?.token ?? null} />
    <output aria-label="values">{JSON.stringify(values)}</output>
  </div>;
}

describe("useDecisionDraft and DraftBanner", () => {
  it("fills the form once from the draft this tab kept, with the banner", async () => {
    window.sessionStorage.setItem(`draft:${TOKEN}`, JSON.stringify({ workspaceId: W, question: "Use Postgres?", outcome: "Yes.", type: "RFC", fields: { summary: "Why" }, sourceCount: 4, expiresAt: Date.now() + 60_000 }));
    render(<PrefilledForm draft={TOKEN} />);
    await waitFor(() => expect(screen.getByRole("note").textContent).toContain("Drafted with AI from 4 replies. Check every field before proposing."));
    expect(JSON.parse(screen.getByLabelText("values").textContent!)).toMatchObject({ question: "Use Postgres?", outcome: "Yes.", type: "RFC", fields: { summary: "Why", motivation: "typed" } });
  });

  it("does nothing for an unknown, expired or other workspace's draft", () => {
    window.sessionStorage.setItem(`draft:${TOKEN}`, JSON.stringify({ workspaceId: W, question: "Q", outcome: "", type: "GENERAL", fields: {}, sourceCount: 1, expiresAt: Date.now() - 1 }));
    render(<PrefilledForm draft={TOKEN} />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(JSON.parse(screen.getByLabelText("values").textContent!).question).toBe("From the quote");
  });
});

describe("AiAssistedBadge", () => {
  it("shows AI-assisted draft only on decisions proposed from a draft", () => {
    const { rerender } = render(<AiAssistedBadge aiAssisted />);
    expect(screen.getByText("AI-assisted draft")).toBeTruthy();
    rerender(<AiAssistedBadge aiAssisted={false} />);
    expect(screen.queryByText("AI-assisted draft")).toBeNull();
  });
});
