import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render as draw, screen, waitFor, within } from "@testing-library/react";
import { UNDO_REASON, type CuratedPremise, type PremiseDraft, type PremiseFindingView } from "@repo/validators/premise";

type Result = { data?: unknown; error?: { message: string; data: { code: string } } | null };
type Options = { onSuccess?: (result: unknown) => void; onError?: () => void; onSettled?: () => void };
const mocks = vi.hoisted(() => ({
  queries: {} as Record<string, Result>,
  // What the server answers a mutation with; an Error refuses it.
  answers: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  notFound: vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/trpc/api-client", async () => {
  const { useState } = await import("react");
  const query = (name: string) => ({ useQuery: () => ({ isLoading: false, isFetching: false, isError: false, refetch: () => undefined, error: null, data: undefined, ...mocks.queries[name] }) });
  const mutation = (name: string) => ({
    useMutation: (options: Options = {}) => {
      const [error, setError] = useState<unknown>(null);
      const mutate = (input: unknown) => {
        mocks.calls.push([name, input]);
        const answer = mocks.answers[name];
        if (answer instanceof Error) { setError(answer); options.onError?.(); } else { setError(null); options.onSuccess?.(answer); }
        options.onSettled?.();
      };
      return { mutate, error, reset: () => setError(null), isPending: false, variables: undefined };
    },
  });
  const names = ["queue", "finding", "drafts", "published", "impact"];
  const actions = ["importDrafts", "publish", "sendBack", "confirm", "reject", "changeByHand", "correct", "setMatching"];
  return { trpc: {
    useUtils: () => ({ premiseCurator: { invalidate: async () => undefined }, home: { needsYou: { invalidate: async () => undefined } } }),
    premiseCurator: Object.fromEntries([...names.map((name) => [name, query(name)]), ...actions.map((name) => [name, mutation(name)])]),
  } };
});

import { ChakraProvider } from "@chakra-ui/react";
import { chooseRowAction } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { CuratorPage, importWords } from "./CuratorPage";
import { FindingPage } from "./FindingPage";
import { FindingsNeed } from "./FindingsNeed";
import { wordsNeedALook } from "./Published";
import { nextWords } from "./shared";

// The row menus need the provider.
const render = (ui: React.ReactElement) => draw(ui, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

const refusal = (code: string, message: string) => Object.assign(new Error(message), { data: { code } });
const draft = (number: number, data: Partial<PremiseDraft> = {}): PremiseDraft => ({
  number, statement: `Fact ${number}`, answer: "NO_LONGER", contentHash: `hash-${number}`, published: false, changed: [], kind: "LICENSE", notice: `Fact ${number} is no longer so`,
  sourceUrl: "https://redis.io/blog/", sourceName: "Redis", changedOn: new Date("2024-03-20"), seenOn: null, until: null, why: "Teams chose it freely.", holdsWhen: "Version 7.2 keeps it.", ifYouReliedOnIt: "Check your version.", instead: null,
  history: [{ on: "2024-03", text: "It moved.", sourceUrl: "https://redis.io/" }], evidence: [{ quote: "will be dual-licensed", url: "https://redis.io/blog/x" }], sentBack: null, blocked: null, ...data,
});
const fact = (number: number, data: Partial<CuratedPremise> = {}): CuratedPremise => ({ number, statement: `Public ${number}`, answer: "HOLDS", changedOn: null, sourceUrl: "https://nodejs.org/", matchingOn: true, notices: null, lastChange: null, blocked: null, ...data });
const show = (drafts: PremiseDraft[], published: CuratedPremise[] = []) => { mocks.queries = { queue: { data: { findings: [], drafts: drafts.length, published: published.length } }, drafts: { data: drafts }, published: { data: published }, impact: { data: { decisions: 2, workspaces: 1 } } }; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); mocks.calls.length = 0; mocks.answers = {}; mocks.queries = {}; mocks.notFound.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the drafts", () => {
  it("nothing is published by opening the page or a draft, and every quote and source is there to read", () => {
    show([draft(31), draft(60)]);
    render(<CuratorPage />);
    expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
    press("Read: Fact 31");
    const panel = screen.getByRole("dialog", { name: "Fact 31" });
    for (const words of ["Fact 31 is no longer so.", "No longer true since 20 March 2024.", "Teams chose it freely.", "Version 7.2 keeps it.", "Check your version.", "“will be dual-licensed”"]) expect(within(panel).getByText(words)).toBeTruthy();
    const source = within(panel).getByRole("link", { name: /Open the source/ });
    expect([source.getAttribute("href"), source.getAttribute("rel")]).toEqual(["https://redis.io/blog/", "noopener noreferrer"]);
    expect(mocks.calls).toEqual([]);
    // One at a time: there is a single Publish button, for the open fact.
    expect(screen.getAllByRole("button", { name: /^Publish/ }).map((button) => button.textContent)).toEqual(["Publish P-0031"]);
  });

  it("publishes the one that was read, says so, and moves the keyboard to the next", () => {
    show([draft(31), draft(60)]);
    mocks.answers.publish = { number: 31 };
    render(<CuratorPage />);
    press("Read: Fact 31");
    press("Publish P-0031");
    expect(mocks.calls).toEqual([["publish", { number: 31, contentHash: "hash-31" }]]);
    expect(screen.getByRole("status").textContent).toBe("P-0031 is published.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fact 60" }));
  });

  it("a text that changes while it is open cannot be published until it is read again", () => {
    show([draft(31)]);
    const view = render(<CuratorPage />);
    press("Read: Fact 31");
    show([draft(31, { contentHash: "newer", why: "Something else." })]);
    view.rerender(<CuratorPage />);
    expect(screen.getByRole("alert").textContent).toContain("This text changed while it was open.");
    const publish = screen.getByRole("button", { name: "Publish P-0031" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    fireEvent.click(publish);
    expect(mocks.calls).toEqual([]);
    press("I have read the new text");
    press("Publish P-0031");
    expect(mocks.calls).toEqual([["publish", { number: 31, contentHash: "newer" }]]);
  });

  it("says why the server refused, and keeps the fact open", () => {
    show([draft(31)]);
    mocks.answers.publish = refusal("CONFLICT", "The text of P-0031 changed after you opened it.");
    render(<CuratorPage />);
    press("Read: Fact 31");
    press("Publish P-0031");
    expect(screen.getByRole("alert").textContent).toBe("The text of P-0031 changed after you opened it.");
  });

  it("a fact that is still true has no Publish button, and says why", () => {
    show([draft(52, { answer: "HOLDS", until: "2028-04-30", blocked: "Nobody is watching it yet." })]);
    render(<CuratorPage />);
    expect(screen.getByRole("heading", { name: /Waiting for daily checks/ })).toBeTruthy();
    press("Read: Fact 52");
    expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
    expect(screen.getByText("Nobody is watching it yet.")).toBeTruthy();
    expect(screen.getByText("Still true, until 30 April 2028.")).toBeTruthy();
  });

  it("sends back with a note, and asks for one", () => {
    show([draft(31)]);
    mocks.answers.sendBack = { number: 31 };
    render(<CuratorPage />);
    press("Read: Fact 31");
    press("Send back P-0031");
    const note = screen.getByLabelText("What should change?");
    expect(document.activeElement).toBe(note);
    const dialog = screen.getByRole("dialog", { name: "Send back P-0031" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    expect(screen.getByRole("alert").textContent).toBe("Say what should change.");
    fireEvent.change(note, { target: { value: " The quote is wrong. " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    expect(mocks.calls).toEqual([["sendBack", { number: 31, note: "The quote is wrong." }]]);
  });

  it("a new text of a public fact is named as one", () => {
    show([draft(31, { published: true, changed: ["the quotes"] })]);
    render(<CuratorPage />);
    press("Read: Fact 31");
    expect(screen.getByText(/public already, with its earlier text. This one is different in: the quotes/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish the new text" })).toBeTruthy();
  });

  it("importing says what it did, and that nothing was published", () => {
    show([]);
    mocks.answers.importDrafts = { added: 35, updated: 0, skipped: [] };
    render(<CuratorPage />);
    press("Import drafts");
    expect(screen.getByRole("status").textContent).toBe("35 drafts added. Nothing was published.");
    expect(importWords({ added: 0, updated: 1, skipped: [12] })).toBe("1 draft updated. Nothing was published. P-0012 left out: a new statement needs a new number.");
    expect(importWords({ added: 0, updated: 0, skipped: [] })).toBe("There is nothing new in the files.");
  });
});

describe("what is published", () => {
  const changeOf = (minutes: number, data = {}) => ({ changeId: "c1", number: 52, answer: "NO_LONGER" as const, fanOutAt: new Date(Date.now() + minutes * 60_000), undoable: minutes > 0, ...data });

  it("changes an answer with a day, a sentence and a source, all asked for", () => {
    show([], [fact(52)]);
    mocks.answers.changeByHand = changeOf(10);
    render(<CuratorPage />);
    press("Change answer: Public 52");
    const dialog = screen.getByRole("dialog", { name: "Change the answer to P-0052" });
    expect(within(dialog).getByText(/2 decisions in 1 workspace rest on it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change and publish" }));
    expect(mocks.calls).toEqual([]);
    const sentence = within(dialog).getByLabelText("What changed, in one sentence");
    expect([within(dialog).getByRole("alert").textContent, document.activeElement]).toEqual(["Say in one sentence what changed.", sentence]);
    fireEvent.change(sentence, { target: { value: "It ended early." } });
    fireEvent.change(within(dialog).getByLabelText("The day it changed"), { target: { value: "2026-12-30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change and publish" }));
    expect(mocks.calls).toEqual([["changeByHand", { number: 52, answer: "NO_LONGER", changedOn: "2026-12-30", summary: "It ended early.", sourceUrl: "https://nodejs.org/" }]]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Undo becomes Correct by itself when the 10 minutes have passed", async () => {
    mocks.answers.correct = { number: 52, answer: "HOLDS" };
    show([], [fact(52, { answer: "NO_LONGER", lastChange: changeOf(10) })]);
    const view = render(<CuratorPage />);
    expect(screen.getByText(/You can undo until/)).toBeTruthy();
    await chooseRowAction("Public 52", "Undo the last change");
    press("Undo the change");
    expect(mocks.calls).toEqual([["correct", { changeId: "c1", reason: UNDO_REASON }]]);
    expect(screen.getByRole("status").textContent).toBe("The change to P-0052 is undone.");

    // Another change, with a moment left.
    show([], [fact(52, { answer: "NO_LONGER", lastChange: { ...changeOf(10), fanOutAt: new Date(Date.now() + 60) } })]);
    view.rerender(<CuratorPage />);
    await waitFor(() => expect(screen.queryByText(/You can undo until/)).toBeNull());
    await chooseRowAction("Public 52", "Correct the last change");
    press("Correct it");
    expect(screen.getByRole("alert").textContent).toContain("at least 10 characters");
    fireEvent.change(screen.getByLabelText("What was wrong?"), { target: { value: "It was another version." } });
    press("Correct it");
    expect(mocks.calls.at(-1)).toEqual(["correct", { changeId: "c1", reason: "It was another version." }]);
  });

  it("shows two counts, flags words that match too much, and turns notices off", async () => {
    show([], [fact(52, { notices: { answered: 20, notAbout: 5 } }), fact(31, { answer: "NO_LONGER", blocked: "Nobody is watching it yet." })]);
    render(<CuratorPage />);
    expect(screen.getByText("20 notices answered, 5 “Not about this”")).toBeTruthy();
    expect(screen.getByText("Check these words")).toBeTruthy();
    expect(screen.getByText("Fewer than 10 notices answered")).toBeTruthy();
    expect([wordsNeedALook({ answered: 10, notAbout: 2 }), wordsNeedALook(null)]).toEqual([false, false]);
    // Nothing turns it back to "Still true" while nobody would watch it.
    expect(screen.queryByRole("button", { name: "Change answer: Public 31" })).toBeNull();
    await chooseRowAction("Public 52", "Turn notices off");
    press("Turn off");
    expect(mocks.calls).toEqual([["setMatching", { number: 52, on: false }]]);
    expect(screen.getByRole("status").textContent).toBe("Notices for P-0052 are off.");
  });
});

describe("the gate", () => {
  it("is the 404 page for everyone else, and asks a curator for two-step sign-in", () => {
    mocks.queries = { queue: { error: refusal("NOT_FOUND", "Not found.") as never } };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<CuratorPage />)).toThrow("NEXT_NOT_FOUND");
    cleanup();
    mocks.queries = { queue: { error: refusal("FORBIDDEN", "Turn on two-step sign-in to look after premises.") as never } };
    render(<CuratorPage />);
    expect(screen.getByRole("link", { name: "Turn on two-step sign-in" }).getAttribute("href")).toBe("/settings/security/two-step");
    expect(screen.queryByRole("button", { name: "Import drafts" })).toBeNull();
  });
});

describe("a finding", () => {
  const finding = (data: Partial<PremiseFindingView> = {}): PremiseFindingView => ({
    id: "f1", number: 3, statement: "PostgreSQL is open source", createdAt: new Date(), status: "OPEN", settledAt: null, rejectReason: null, corrected: false, whatChanged: "The license file in postgres/postgres is not the one we last accepted.",
    before: "GitHub names no license", observed: "GitHub reads it as MIT", answer: "HOLDS", answerIfConfirmed: "NO_LONGER", impact: { decisions: 0, workspaces: 0 }, suggestion: { changedOn: "2026-12-30", summary: "The license file changed.", sourceUrl: "https://www.postgresql.org/" },
    sourceUrl: "https://www.postgresql.org/", compareUrl: "https://github.com/postgres/postgres/commits/HEAD/COPYRIGHT", change: null, details: { Check: "REPO_LICENSE" }, ...data,
  });

  it("reads in order, and keeps the check's own words in the closed details (FR-19)", () => {
    mocks.queries = { finding: { data: finding() } };
    render(<FindingPage findingId="f1" />);
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Is this real?", "What changed", "See for yourself", "What happens next"]);
    expect(screen.getByText("REPO_LICENSE").closest("details")?.open).toBe(false);
    expect(screen.getByText(/No decision rests on this yet/)).toBeTruthy();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Not a real change", "Confirm"]);
  });

  it("confirms with the three fields filled in, and one press settles a false alarm", () => {
    mocks.queries = { finding: { data: finding() } };
    render(<FindingPage findingId="f1" />);
    press("Confirm");
    expect(mocks.calls).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText("What changed, in one sentence"));
    press("Confirm and publish");
    expect(mocks.calls).toEqual([["confirm", { findingId: "f1", changedOn: "2026-12-30", summary: "The license file changed.", sourceUrl: "https://www.postgresql.org/" }]]);
    press("Back");
    press("Not a real change");
    press("Only the wording changed");
    expect(mocks.calls.at(-1)).toEqual(["reject", { findingId: "f1", reason: "WORDING" }]);
  });

  it("settled in another tab: shows what was recorded, and no buttons (FR-24)", () => {
    mocks.queries = { finding: { data: finding({ status: "REJECTED", settledAt: new Date(), rejectReason: "MISREAD" }) } };
    render(<FindingPage findingId="f1" />);
    expect(screen.getByText(/Not a real change: Commons read it wrong/)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("speaks of reopening only once it exists", () => {
    const impact = { decisions: 7, workspaces: 3 };
    expect(nextWords(impact, "NO_LONGER", false)).toBe("The public answer changes now. 7 decisions in 3 workspaces rest on it. You can undo for 10 minutes.");
    expect(nextWords(impact, "NO_LONGER", true)).toBe("The public answer changes now. 7 decisions in 3 workspaces will reopen in 10 minutes. You can undo until then.");
  });

  it("is a card on Home that leads to it, and nothing without one (FR-18)", () => {
    const { container, rerender } = render(<FindingsNeed findings={undefined} />);
    expect(container.innerHTML).toBe("");
    rerender(<FindingsNeed findings={[{ id: "f1", number: 3, statement: "PostgreSQL is open source", createdAt: new Date() }]} />);
    expect(screen.getByRole("link", { name: /Look at it/ }).getAttribute("href")).toBe("/premises/curate/f1");
  });
});
