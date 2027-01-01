import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

// Signature depth (H2) row 2: types, template fields, the options matrix and
// a decision's details on the form and the record (FRD, F5 to F7, FR-13 to
// FR-22). The API is mocked; the server's own checks have real-database tests.

const mocks = vi.hoisted(() => ({
  workspaceId: "c000000000000000000000001",
  discussionId: "c000000000000000000000003",
  params: "",
  create: vi.fn(),
  push: vi.fn(),
  setOwner: vi.fn(),
  setBadges: vi.fn(),
  setDates: vi.fn(),
  setAssumptions: vi.fn(),
  members: [
    { userId: "user-1", user: { id: "user-1", name: "Maya", username: "maya" } },
    { userId: "user-2", user: { id: "user-2", name: "Sam", username: "sam" } },
  ],
}));

vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }), useSearchParams: () => new URLSearchParams(mocks.params) }));
// The promoted source quotes its reply (row 3's PromotionSourceQuote).
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: { comment: { getById: { useQuery: () => ({ data: { id: "c000000000000000000000009", body: "Should we move to queues?", author: { id: "user-2", name: "Sam", username: "sam" }, createdAt: new Date("2026-12-20T10:00:00Z") }, error: null }) } } },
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
vi.mock("@/hooks/useDecisionDetails", () => ({
  useDecisionDetailsActions: () => ({
    setOwner: { mutate: mocks.setOwner, isPending: false, error: null },
    setBadges: { mutate: mocks.setBadges, isPending: false, error: null },
    setDates: { mutate: mocks.setDates, isPending: false, error: null },
    setAssumptions: { mutate: mocks.setAssumptions, isPending: false, error: null },
  }),
}));
// Linking and answering have their own tests (components/premises).
vi.mock("@/hooks/usePremiseActions", () => ({
  usePremiseActions: () => Object.fromEntries(["link", "unlink", "answer"].map((name) => [name, { mutate: vi.fn(), isPending: false, error: null }])),
  usePremiseRecheck: () => ({ data: [] }),
  usePremiseSearch: () => ({ data: undefined, error: null, isLoading: false }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("@/hooks/useWorkspaceMembers", () => ({ useWorkspaceMembers: () => ({ members: { data: { pages: [{ items: mocks.members }] }, hasNextPage: false } }) }));

import { CreateDecisionForm, questionFromQuote } from "./CreateDecisionForm";
import { DecisionBadges } from "./DecisionBadges";
import { DecisionDetailsPanel } from "./DecisionDetailsPanel";
import { OptionsMatrixView } from "./OptionsMatrix";
import { DecisionReasons } from "./DecisionReasons";
import { finalizeBlocker } from "./TemplateFields";
import { DecisionAlternatives, DecisionWhy } from "./DecisionWhy";

function form(props: Partial<Parameters<typeof CreateDecisionForm>[0]> = {}) {
  return <CreateDecisionForm workspaceId={mocks.workspaceId} discussionId={mocks.discussionId} discussionTitle="Initial discussion" onCancel={vi.fn()} {...props} />;
}

type Record = Parameters<typeof DecisionDetailsPanel>[0]["record"];
function record(overrides: Partial<Record> = {}): Record {
  return {
    id: "c000000000000000000000002", workspaceId: mocks.workspaceId, version: 4, status: "PROPOSED",
    question: "Which queue?", outcome: "BullMQ", rationale: null, alternatives: null, followUp: null,
    type: "GENERAL", templateFields: null, optionsMatrix: null, confidence: null, reversibility: null,
    ownerId: "user-1", owner: { id: "user-1", label: "Maya" }, revisitAt: null, outcomeReviewAt: null,
    assumptions: [], createdById: "user-1",
    ...overrides,
  } as Record;
}

const matrix = {
  criteria: [{ id: "c1", label: "Cost", weight: 3 }, { id: "c2", label: "Speed", weight: 1 }],
  options: [
    { id: "o1", label: "BullMQ", scores: { c1: 2, c2: 5 } },
    { id: "o2", label: "Vercel Queues", scores: { c1: 5, c2: 3 } },
  ],
  chosenOptionId: "o1",
};

describe("decision types and templates on the form", () => {
  beforeEach(() => {
    mocks.params = "";
    mocks.create.mockReset().mockResolvedValue({ id: "c000000000000000000000002" });
    mocks.push.mockReset();
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { fn(0); return 1; });
    vi.stubGlobal("crypto", { randomUUID: () => "key-11111111" });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("offers six types with General first and shows exactly the chosen type's fields", () => {
    render(form());
    const group = screen.getByRole("group", { name: "Decision type" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.closest("label")?.querySelector("span")?.textContent)).toEqual(["General", "ADR", "RFC", "Product", "Policy", "Incident"]);
    expect((radios[0] as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText("Why")).toBeTruthy();
    expect(screen.getByLabelText("Follow-up")).toBeTruthy();
    fireEvent.click(within(group).getByRole("radio", { name: /Incident/ }));
    expect(screen.getByLabelText(/Impact/, { selector: "textarea" })).toBeTruthy();
    expect(screen.getByText("(required)")).toBeTruthy();
    expect(screen.queryByLabelText("Why")).toBeNull();
    expect(["Cause", "Fix", "Prevention"].every((label) => screen.getByLabelText(label))).toBe(true);
  });

  it("keeps shared text when the type changes and says where the rest went", () => {
    render(form());
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "It is simpler" } });
    fireEvent.change(screen.getByLabelText("Alternatives considered"), { target: { value: "Kafka" } });
    fireEvent.click(screen.getByRole("radio", { name: /ADR/ }));
    expect((screen.getByLabelText("Alternatives considered") as HTMLTextAreaElement).value).toBe("Kafka");
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain("Fields not in ADR are kept until you close the form.");
    fireEvent.click(screen.getByRole("radio", { name: /General/ }));
    expect((screen.getByLabelText("Why") as HTMLTextAreaElement).value).toBe("It is simpler");
  });

  it("requires the type's required field, then sends only that type's fields", async () => {
    render(form());
    fireEvent.change(screen.getByLabelText("Decision question"), { target: { value: "Adopt queues?" } });
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Left behind" } });
    fireEvent.click(screen.getByRole("radio", { name: /ADR/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    expect((await screen.findByText("ADR decisions need context.")).getAttribute("role")).toBe("alert");
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Context/, { selector: "textarea" }), { target: { value: "Jobs time out" } });
    fireEvent.change(screen.getByLabelText("Confidence"), { target: { value: "HIGH" } });
    fireEvent.change(screen.getByLabelText("Reversibility"), { target: { value: "ONE_WAY" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    const sent = mocks.create.mock.calls[0][0];
    expect(sent).toMatchObject({ type: "ADR", templateFields: { context: "Jobs time out" }, confidence: "HIGH", reversibility: "ONE_WAY", question: "Adopt queues?" });
    expect(sent.rationale).toBeUndefined();
  });

  it("builds an options matrix, totals it live and sends the highest as chosen by default", async () => {
    render(form());
    fireEvent.change(screen.getByLabelText("Decision question"), { target: { value: "Which queue?" } });
    fireEvent.click(screen.getByRole("button", { name: "Add options matrix" }));
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    expect(await screen.findByText("Give every criterion and option a name.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Criterion 1 name"), { target: { value: "Cost" } });
    fireEvent.change(screen.getByLabelText("Option 1 name"), { target: { value: "BullMQ" } });
    fireEvent.change(screen.getByLabelText("Option 2 name"), { target: { value: "Vercel Queues" } });
    fireEvent.change(screen.getByLabelText("Weight of Cost"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Score for Vercel Queues on Cost"), { target: { value: "4" } });
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")[2]!.textContent).toContain("20");
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0].optionsMatrix).toEqual({
      criteria: [{ id: "c1", label: "Cost", weight: 5 }],
      options: [{ id: "o1", label: "BullMQ", scores: { c1: 3 } }, { id: "o2", label: "Vercel Queues", scores: { c1: 4 } }],
      chosenOptionId: "o2",
    });
  });

  it("marks a choice over a higher total and keeps option and criterion limits", () => {
    render(form());
    fireEvent.click(screen.getByRole("button", { name: "Add options matrix" }));
    fireEvent.change(screen.getByLabelText("Score for Option 2 on criterion 1"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("radio", { name: "Choose Option 1" }));
    expect(screen.getByText("Chosen over a higher total.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Remove option 1" }) as HTMLButtonElement).disabled).toBe(true);
    for (let index = 0; index < 6; index += 1) fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    expect((screen.getByRole("button", { name: "Add option" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove matrix" }));
    expect(screen.getByRole("button", { name: "Add options matrix" })).toBeTruthy();
  });

  it("prefills from a promoted comment and sends its id and quote", async () => {
    mocks.params = "fromComment=c000000000000000000000009&quote=Should+we+move+to+queues%3F%0AThey+retry+for+us.";
    const onPrefill = vi.fn();
    render(form({ onPrefill }));
    expect(onPrefill).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Decision question") as HTMLInputElement).value).toBe("Should we move to queues?");
    expect(screen.getByText(/They retry for us/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ sourceCommentId: "c000000000000000000000009", sourceQuote: "Should we move to queues?\nThey retry for us." });
  });

  it("cuts a long quote's first line to fit a question", () => {
    expect(questionFromQuote("\n  First line  \nSecond")).toBe("First line");
    expect(questionFromQuote("x".repeat(300))).toHaveLength(240);
  });
});

describe("types, badges and the matrix on the record", () => {
  afterEach(cleanup);

  it("shows a type's sections in order with its required field even when empty", () => {
    const product = { type: "PRODUCT", status: "DECIDED", alternatives: "Build it ourselves", templateFields: { bet: "Self-serve onboarding" } } as const;
    render(<><DecisionWhy record={product} /><DecisionAlternatives record={product} /></>);
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Why we chose it", "Problem", "The bet", "What we turned down"]);
    expect(screen.getByText("Build it ourselves")).toBeTruthy();
    expect(screen.getByText("Not recorded yet.")).toBeTruthy();
  });

  it("gives a lone rationale no second heading, and words a proposal as not chosen yet", () => {
    const proposal = { type: "GENERAL", status: "PROPOSED", rationale: null, alternatives: "Kafka" } as const;
    render(<><DecisionWhy record={proposal} /><DecisionAlternatives record={proposal} /></>);
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Why", "What else was considered"]);
    expect(screen.getByText("Not recorded yet.")).toBeTruthy();
  });

  it("says what finalizing still needs for each type", () => {
    expect(finalizeBlocker({ type: "GENERAL", outcome: "Yes", rationale: null })).toBe("Add an outcome and rationale before finalizing");
    expect(finalizeBlocker({ type: "GENERAL", outcome: "Yes", rationale: "Because" })).toBeNull();
    expect(finalizeBlocker({ type: "ADR", outcome: "Yes", templateFields: {} })).toBe("Add Context before finalizing this ADR");
    expect(finalizeBlocker({ type: "ADR", outcome: "Yes", templateFields: { context: "Load" } })).toBeNull();
    expect(finalizeBlocker({ type: "ADR", outcome: null, templateFields: { context: "Load" } })).toBe("Add an outcome before finalizing");
  });

  it("names badges in words, leaving General out of lists", () => {
    const view = render(<DecisionBadges type="GENERAL" confidence="LOW" reversibility="ONE_WAY" />);
    expect(view.container.textContent).toBe("Low confidenceOne-way door");
    view.rerender(<DecisionBadges type="RFC" />);
    expect(view.container.textContent).toBe("Type: RFC");
    view.rerender(<DecisionBadges type="GENERAL" />);
    expect(view.container.textContent).toBe("");
  });

  it("ranks options by total, marks the chosen one and a choice over a higher total", () => {
    render(<OptionsMatrixView value={matrix} />);
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("Vercel Queues");
    expect(rows[0]!.textContent).toContain("18");
    expect(rows[1]!.textContent).toContain("BullMQ");
    expect(rows[1]!.textContent).toContain("Chosen");
    expect(screen.getByText("Chosen over a higher total.")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Rank", "Option", "Cost ×3", "Speed ×1", "Total"]);
  });
});

describe("decision details panel", () => {
  beforeEach(() => {
    for (const fn of [mocks.setOwner, mocks.setBadges, mocks.setDates, mocks.setAssumptions]) fn.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  const panel = (overrides: Partial<Record> = {}, steward = true) =>
    <DecisionDetailsPanel workspaceId={mocks.workspaceId} decisionId="c000000000000000000000002" record={record(overrides)} steward={steward} />;

  it("lets a steward set badges with the record's version", () => {
    render(panel());
    fireEvent.change(screen.getByLabelText("Confidence", { selector: "select" }), { target: { value: "MEDIUM" } });
    expect(mocks.setBadges).toHaveBeenCalledWith({ workspaceId: mocks.workspaceId, decisionId: "c000000000000000000000002", expectedVersion: 4, confidence: "MEDIUM" });
    fireEvent.change(screen.getByLabelText("Reversibility", { selector: "select" }), { target: { value: "" } });
    expect(mocks.setBadges).toHaveBeenLastCalledWith(expect.objectContaining({ reversibility: null }));
  });

  it("changes the owner to another member", () => {
    render(panel());
    const owner = screen.getByRole("group", { name: "Owner" });
    fireEvent.change(within(owner).getByLabelText("Choose the owner"), { target: { value: "user-2" } });
    fireEvent.click(within(owner).getByRole("button", { name: "Save" }));
    expect(mocks.setOwner).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "user-2", expectedVersion: 4 }), expect.anything());
  });

  it("sets a revisit date from a quick pick and shows an overdue one", () => {
    const view = render(panel());
    const revisit = screen.getByRole("group", { name: "Revisit" });
    expect(revisit.textContent).toContain("No revisit date");
    fireEvent.click(within(revisit).getByRole("button", { name: "3 months" }));
    fireEvent.click(within(revisit).getByRole("button", { name: "Save" }));
    expect(mocks.setDates).toHaveBeenCalledWith(expect.objectContaining({ revisitAt: "2027-04-10" }));
    view.rerender(panel({ revisitAt: new Date("2027-01-05T00:00:00Z") } as Partial<Record>));
    expect(screen.getByRole("group", { name: "Revisit" }).textContent).toContain("Revisit overdue since Jan 5, 2027");
    fireEvent.click(screen.getByRole("button", { name: "Clear revisit date" }));
    expect(mocks.setDates).toHaveBeenLastCalledWith(expect.objectContaining({ revisitAt: null }));
  });

  const reasons = (overrides: Partial<Record> = {}, steward = true) =>
    <DecisionReasons workspaceId={mocks.workspaceId} decisionId="c000000000000000000000002" record={record(overrides)} steward={steward} />;

  it("edits assumptions as a full ordered list", () => {
    render(reasons({ assumptions: [{ id: "c000000000000000000000011", text: "Traffic stays flat", state: "HOLDING", note: null, checkedAt: null }] } as Partial<Record>));
    fireEvent.click(screen.getByRole("button", { name: "Edit assumptions" }));
    fireEvent.change(screen.getByLabelText("State of assumption 1"), { target: { value: "FAILED" } });
    fireEvent.click(screen.getByRole("button", { name: /Add assumption/ }));
    fireEvent.change(screen.getByLabelText("Assumption 2"), { target: { value: "  The team has capacity " } });
    fireEvent.click(screen.getByRole("button", { name: "Save assumptions" }));
    expect(mocks.setAssumptions).toHaveBeenCalledWith({
      workspaceId: mocks.workspaceId, decisionId: "c000000000000000000000002", expectedVersion: 4,
      assumptions: [
        { id: "c000000000000000000000011", text: "Traffic stays flat", state: "FAILED", note: null },
        { text: "The team has capacity", state: "HOLDING", note: null },
      ],
    }, expect.anything());
  });

  it("shows each reason as a pier with its state, and its note when selected", () => {
    const held = { id: "c000000000000000000000012", text: "We know it", state: "HOLDING", note: null, checkedAt: null };
    const assumptions = [{ id: "c000000000000000000000011", text: "Traffic stays flat", state: "FAILED", note: "It doubled", checkedAt: null }, held];
    const view = render(reasons({ assumptions } as Partial<Record>, false));
    const names = () => within(screen.getByRole("list", { name: "What this rests on" })).getAllByRole("button").map((button) => button.textContent);
    expect(names()).toEqual(["Traffic stays flat No longer true", "We know it Marked as holding"]);
    expect(screen.queryByText("It doubled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Traffic/ }));
    expect(screen.getByRole("status").textContent).toContain("It doubled");
    expect(screen.queryByRole("button", { name: /assumptions|Link/ })).toBeNull();
    // It changes while the record is open.
    view.rerender(reasons({ assumptions: [assumptions[0], { ...held, state: "FAILED" }] } as Partial<Record>, false));
    expect(names()[1]).toBe("We know it No longer true");
    expect(screen.getByText("“We know it” is no longer true.")).toBeTruthy();
  });

  it("offers a first reason to a steward, and nothing to change on a replaced decision", () => {
    const view = render(reasons());
    expect(screen.getByText("Nothing written down yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a reason" }));
    expect(screen.getByLabelText("Assumption 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    view.rerender(reasons({ status: "SUPERSEDED" }));
    expect(screen.getByText("Nothing written down yet")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is read-only for other members and for a replaced decision", () => {
    const view = render(panel({ confidence: "HIGH" }, false));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("High confidence")).toBeTruthy();
    view.rerender(panel({ status: "SUPERSEDED" }, true));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Kept as they were when this decision was replaced.")).toBeTruthy();
  });
});
