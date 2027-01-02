import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Public premises where decisions are written and read (row A13b): the
// proposal form, the poll's dialog, the record's assumptions, the notices on a
// record and the Finalize dialog. The matcher is the real one.
const mocks = vi.hoisted(() => ({
  create: vi.fn(), setAssumptions: vi.fn(), link: vi.fn(), unlink: vi.fn(), answer: vi.fn(),
  record: null as unknown, recheck: [] as unknown[], draft: null as unknown,
}));
const mutation = (fn: unknown) => ({ mutate: fn, mutateAsync: fn, isPending: false, isSuccess: false, error: null, reset: vi.fn() });
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: {
  useUtils: () => ({ poll: { get: { invalidate: vi.fn() } }, decision: { listByWorkspace: { invalidate: vi.fn() } } }),
  decision: { create: { useMutation: () => mutation(mocks.create) } },
} }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
vi.mock("@/components/intelligence/checks/SimilarDecisions", () => ({ SimilarDecisionsForForm: () => null }));
vi.mock("@/components/intelligence/checks/DecisionChecks", () => ({ DecisionChecks: () => null }));
vi.mock("@/components/intelligence/checks/useDecisionCheck", () => ({ useDecisionCheck: () => ({ run: async (_draft: unknown, submit: () => unknown) => { await submit(); }, checking: false, status: null, dialog: null }) }));
vi.mock("@/hooks/useDecision", () => ({ useDecisionActions: () => ({ create: mutation(mocks.create) }), useDecisionDetail: () => ({ data: mocks.record }) }));
vi.mock("@/hooks/usePoll", () => ({ usePollConvertDraft: () => ({ data: mocks.draft, error: null, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/useDecisionDetails", () => ({ useDecisionDetailsActions: () => Object.fromEntries(["setOwner", "setBadges", "setDates", "setAssumptions"].map((name) => [name, mutation(name === "setAssumptions" ? mocks.setAssumptions : vi.fn())])) }));
vi.mock("@/hooks/useWorkspaceMembers", () => ({ useWorkspaceMembers: () => ({ members: { data: { pages: [{ items: [] }] }, hasNextPage: false } }) }));
vi.mock("@/components/teams/DecisionTeamField", () => ({ DecisionTeamField: () => null }));
vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("@/hooks/usePremiseActions", () => ({
  usePremiseActions: () => ({ link: mutation(mocks.link), unlink: mutation(mocks.unlink), answer: mutation(mocks.answer) }),
  usePremiseRecheck: () => ({ data: mocks.recheck }),
  usePremiseSearch: () => ({ data: { items: [{ number: 60, statement: "Node 20 gets security fixes", answer: "NO_LONGER", changedOn: "2026-04-30T00:00:00Z", seenOn: null }], total: 1 }, error: null, isLoading: false }),
}));

import { ConvertPollDialog } from "@/components/poll/ConvertPollDialog";
import { CreateDecisionForm } from "@/components/decision/CreateDecisionForm";
import { DecisionReasons } from "@/components/decision/DecisionReasons";
import { matchText } from "@/lib/premises/match/text";
import { FinalizeNotices } from "./record/FinalizeNotices";
import { RecordNotices } from "./record/RecordNotices";

const ws = "c000000000000000000000001", id = "c000000000000000000000002";
const entry = {
  number: 60, statement: "Node 20 gets security fixes", kind: "END_OF_SUPPORT", answer: "NO_LONGER", since: "2026-04-30", until: null, seenOn: null,
  notice: "Node 20 no longer gets security fixes", instead: null, brokenFrom: null, holdsWhen: null, sourceUrl: "https://nodejs.org/", sourceName: "Node.js",
  match: { names: ["Node", "Node.js"], version: "20" },
};
const { match: _match, ...shown } = entry; void _match;
const fetched = vi.fn();
const HEADLINE = /^Node 20 no longer gets security fixes/;
const findNotice = () => screen.findByText(HEADLINE, { selector: "strong" }, { timeout: 4000 });

beforeEach(() => {
  for (const fn of [mocks.create, mocks.setAssumptions, mocks.link, mocks.unlink, mocks.answer, fetched]) fn.mockReset();
  mocks.create.mockResolvedValue({ id });
  mocks.record = null; mocks.recheck = [];
  fetched.mockImplementation(async () => new Response(JSON.stringify({ entries: [entry] }), { status: 200 }));
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the proposal form", () => {
  const form = () => render(<CreateDecisionForm workspaceId={ws} discussionId={id} discussionTitle="Runtime" onCancel={vi.fn()} />);
  const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("shows a notice while the outcome is written, sends nothing of the text, and saves the answer with the decision", async () => {
    form();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    type(/^Decision question/, "Which runtime?");
    type(/^Proposed outcome/, "We run everything on Node 20.");
    await findNotice();
    fireEvent.click(screen.getByRole("button", { name: "Rely on it anyway" }));
    fireEvent.change(screen.getByLabelText(/^Why is it/), { target: { value: "Until March" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The list and nothing else: no parameter, no body.
    for (const [address, init] of fetched.mock.calls) {
      expect(address).toBe("/api/premises/match");
      expect(Object.keys(init).sort()).toEqual(["cache", "signal"]);
    }
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.lastCall![0]).toMatchObject({ outcome: "We run everything on Node 20.", premiseAnswers: [{ number: 60, answer: "RELIED", note: "Until March" }] });
  });

  it("proposes with an unanswered notice, and when the list cannot load", async () => {
    form();
    type(/^Decision question/, "Do we stay on Node 20?");
    await findNotice();
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.lastCall![0]).not.toHaveProperty("premiseAnswers");
    cleanup();
    fetched.mockRejectedValue(new Error("offline"));
    form();
    type(/^Decision question/, "Do we stay on Node 20?");
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
  });
});

describe("converting a poll", () => {
  it("shows the notice in the dialog and sends the answer", async () => {
    mocks.draft = { question: "Which runtime?", outcome: "Node 20 won the vote.", alternatives: "Redis" };
    render(<ConvertPollDialog workspaceId={ws} pollId={id} privateSource={false} onClose={vi.fn()} />);
    await findNotice();
    fireEvent.click(screen.getByRole("button", { name: "Not about this" }));
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.lastCall![0]).toMatchObject({ sourcePollId: id, premiseAnswers: [{ number: 60, answer: "NOT_ABOUT" }] });
  });
});

describe("the assumptions of a record", () => {
  const base = { id, workspaceId: ws, version: 4, status: "DECIDED", owner: null, ownerId: null, teamId: null, confidence: null, reversibility: null, revisitAt: null, outcomeReviewAt: null, premiseNotices: [] };
  const premise = { number: 60, statement: entry.statement, answer: "NO_LONGER", changedOn: new Date("2026-04-30T00:00:00Z"), sourceUrl: entry.sourceUrl, sourceName: entry.sourceName };
  const panel = (assumptions: unknown[], steward = true) => render(<DecisionReasons workspaceId={ws} decisionId={id} steward={steward} record={{ ...base, assumptions } as never} />);
  const own = { id: "a1", text: "We know it", state: "HOLDING", note: null, checkedAt: null, acknowledgedAt: null, premise: null };

  it("links a reason, and says that a decided decision stands", () => {
    panel([own]);
    fireEvent.click(screen.getByRole("button", { name: "We know it Marked as holding" }));
    fireEvent.click(screen.getByRole("button", { name: /^Link a public premise/ }));
    expect(screen.getByText(/The decision stands\.$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /P-0060/ }));
    expect(mocks.link).toHaveBeenCalledWith({ workspaceId: ws, decisionId: id, expectedVersion: 4, number: 60, assumptionId: "a1" });
  });

  it("shows what a linked reason rests on; only a steward can unlink", () => {
    panel([{ ...own, state: "FAILED", premise }], false);
    const pier = () => screen.getByRole("button", { name: "We know it No longer true P-0060" });
    fireEvent.click(pier());
    expect(screen.getByRole("status").textContent).toBe("We know it. No longer true.Public premise P-0060Since 30 April 2026");
    expect(screen.getByRole("link", { name: /Node\.js/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Unlink|Link/ })).toBeNull();
    cleanup();
    panel([{ ...own, state: "FAILED", premise }]);
    fireEvent.click(pier());
    fireEvent.click(screen.getByRole("button", { name: "Unlink P-0060" }));
    expect(mocks.unlink).toHaveBeenCalledWith({ workspaceId: ws, decisionId: id, expectedVersion: 4, assumptionId: "a1" });
  });

  it("has no state to set for a linked reason, and sends none", async () => {
    panel([{ ...own, state: "FAILED", premise }, { ...own, id: "a2", text: "Ours" }]);
    fireEvent.click(screen.getByRole("button", { name: "Edit assumptions" }));
    expect(screen.queryByLabelText("State of assumption 1")).toBeNull();
    expect(screen.getByLabelText("State of assumption 2")).toBeTruthy();
    await findNotice();
    fireEvent.click(screen.getByRole("button", { name: "Not about this" }));
    fireEvent.click(screen.getByRole("button", { name: "Save assumptions" }));
    expect(mocks.setAssumptions.mock.lastCall![0]).toEqual({
      workspaceId: ws, decisionId: id, expectedVersion: 4,
      assumptions: [{ id: "a1", text: "We know it", note: null, premise: 60 }, { id: "a2", text: "Ours", state: "HOLDING", note: null }],
      premiseAnswers: [{ number: 60, answer: "NOT_ABOUT" }],
    });
  });
});

describe("the notices on a record", () => {
  const notice = (extra = {}) => ({ id: "n1", field: "outcome", matched: "Node 20", premise: shown, answer: null, note: null, answeredById: null, answeredBy: null, answeredAt: null, ...extra });
  const show = (notices: unknown[], canAnswer = true, status = "PROPOSED") => {
    mocks.record = { status, premiseNotices: notices };
    return render(<RecordNotices workspaceId={ws} decisionId={id} version={4} canAnswer={canAnswer} />);
  };

  it("renders nothing without one", () => {
    expect(show([]).container.innerHTML).toBe("");
  });

  it("asks before finalizing, and whoever can edit the reasons answers", () => {
    show([notice()]);
    expect(screen.getByRole("heading", { name: "Check before you finalize" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not about this" }));
    expect(mocks.answer.mock.lastCall![0]).toEqual({ workspaceId: ws, decisionId: id, expectedVersion: 4, number: 60, answer: "NOT_ABOUT" });
  });

  it("is read by everyone else, without buttons and without what was put aside", () => {
    const { container } = show([notice()], false);
    expect(screen.getByText(HEADLINE, { selector: "strong" })).toBeTruthy();
    expect(within(container).queryByRole("button")).toBeNull();
    cleanup();
    expect(show([notice({ answer: "NOT_ABOUT" })], false).container.innerHTML).toBe("");
  });

  it("names who relied on it, and keeps that answer until there is another", () => {
    show([notice({ answer: "RELIED", note: "They only run Node 20.", answeredById: "maya", answeredBy: "Maya Okafor" })], true, "DECIDED");
    expect(screen.getByRole("heading", { name: "Facts that are no longer true" })).toBeTruthy();
    expect(screen.getByText(/Maya Okafor: They only run Node 20\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change answer" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep the answer as it was" }));
    expect(screen.getByText(/Maya Okafor: They only run Node 20\./)).toBeTruthy();
    expect(mocks.answer).not.toHaveBeenCalled();
  });

  it("lists only the unanswered ones in the Finalize dialog, with nothing to press", () => {
    mocks.recheck = [notice({ id: null }), notice({ premise: { ...shown, number: 61, notice: "Another" }, answer: "NOT_ABOUT" })];
    const { container } = render(<FinalizeNotices workspaceId={ws} decisionId={id} />);
    expect(screen.getByText("This decision relies on a fact that is no longer true")).toBeTruthy();
    expect(screen.queryByText("Another.")).toBeNull();
    expect(within(container).queryByRole("button")).toBeNull();
    act(() => { mocks.recheck = []; });
  });
});

describe("speed", () => {
  it("matches 5,000 characters against 300 premises well within a pause in typing", () => {
    const entries = Array.from({ length: 300 }, (_, index) => ({ ...entry, number: index + 1, match: { names: [`Product${index}`, `product-${index}`], version: String(index) } }));
    const text = "We run Product7 7 on every host, and the team knows it well. ".repeat(90).slice(0, 5000);
    matchText("outcome", text, entries as never);
    const times = Array.from({ length: 9 }, () => { const from = performance.now(); matchText("outcome", text, entries as never); return performance.now() - from; }).sort((a, b) => a - b);
    // The median, and far above what it takes, so a busy machine does not fail it.
    expect(times[4]).toBeLessThan(150);
  });
});
