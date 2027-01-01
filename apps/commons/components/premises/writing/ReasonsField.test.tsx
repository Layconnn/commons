import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PremiseAnnouncer } from "./FieldNotices";
import { ReasonsField } from "./ReasonsField";
import { SAMPLE_ENTRIES, sampleMatch } from "./sample";
import type { Reason } from "./types";
import { MATCH_DELAY_MS, premisePayload, reasonFields, usePremiseNotices } from "./usePremiseNotices";

const release = vi.hoisted(() => ({ checks: true }));
vi.mock("@/lib/premises/release", () => ({ get CHECKS_LIVE() { return release.checks; } }));
const search = vi.hoisted(() => ({ items: [] as unknown[], total: 0 }));
vi.mock("@/hooks/usePremiseActions", () => ({ usePremiseSearch: () => ({ data: { items: search.items, total: search.total }, error: null, isLoading: false }) }));

const payload = vi.fn();
const submit = vi.fn();

function Form({ initial = [], entries = SAMPLE_ENTRIES }: { initial?: Reason[]; entries?: typeof SAMPLE_ENTRIES }) {
  const [reasons, setReasons] = useState(initial);
  const premises = usePremiseNotices({ fields: reasonFields("new", reasons), entries, match: sampleMatch });
  payload(premisePayload(reasons, "new", premises.answers));
  return <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <ReasonsField prefix="new" value={reasons} onChange={setReasons} premises={premises} />
    <PremiseAnnouncer premises={premises} />
  </form>;
}

const reasonBox = (number: number) => screen.getByLabelText<HTMLTextAreaElement>(`Reason ${number}`);
const settle = () => act(() => { vi.advanceTimersByTime(MATCH_DELAY_MS); });
const write = (number: number, value: string) => { fireEvent.change(reasonBox(number), { target: { value } }); settle(); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const sent = () => payload.mock.lastCall?.[0];
const reason = (key: string, text: string, premise: number | null = null): Reason => ({ key, text, premise });

beforeEach(() => { vi.useFakeTimers(); payload.mockReset(); submit.mockReset(); release.checks = true; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("ReasonsField", () => {
  it("is optional, and adds reasons by button and by Enter without submitting", () => {
    render(<Form />);
    expect(screen.getByRole("group", { name: "What does this rest on?" })).toBeTruthy();
    expect(sent()).toEqual({ reasons: [], premiseAnswers: [] });
    press("Add a reason");
    expect(document.activeElement).toBe(reasonBox(1));
    fireEvent.keyDown(reasonBox(1), { key: "Enter" });
    expect(screen.queryByLabelText("Reason 2")).toBeNull();
    write(1, "We know it well");
    fireEvent.keyDown(reasonBox(1), { key: "Enter" });
    expect(document.activeElement).toBe(reasonBox(2));
    expect(submit).not.toHaveBeenCalled();
    expect(sent().reasons).toEqual([{ text: "We know it well" }]);
  });

  it("stops at ten", () => {
    render(<Form initial={Array.from({ length: 10 }, (_, index) => reason(String(index + 1), `Reason ${index}`))} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "10 reasons at most" }).disabled).toBe(true);
    fireEvent.keyDown(reasonBox(10), { key: "Enter" });
    expect(screen.queryByLabelText("Reason 11")).toBeNull();
  });

  it("removes a reason with its notice and keeps the keyboard in the list", () => {
    render(<Form initial={[reason("1", "Node 20 gets security fixes"), reason("2", "We know it well")]} />);
    settle();
    expect(screen.getByText(/Node 20 no longer gets/, { selector: "strong" })).toBeTruthy();
    press("Remove reason 1");
    expect(screen.queryByText(/Node 20 no longer gets/, { selector: "strong" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove reason 1" }));
    press("Remove reason 1");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a reason" }));
  });

  it("offers to watch a premise that holds, links it and can stop", () => {
    render(<Form initial={[reason("1", "Node 24 gets security fixes")]} />);
    settle();
    expect(screen.getByRole("status").textContent).toBe("");
    press("Watch this: P-0052, true until 30 April 2028");
    expect(sent().reasons).toEqual([{ text: "Node 24 gets security fixes", premise: 52 }]);
    expect(screen.getByText("Watching P-0052, true until 30 April 2028")).toBeTruthy();
    const stop = screen.getByRole("button", { name: "Stop watching P-0052" });
    expect(document.activeElement).toBe(stop);
    fireEvent.click(stop);
    expect(sent().reasons).toEqual([{ text: "Node 24 gets security fixes" }]);
  });

  it("until the daily checks run, offers no watching and never says it", () => {
    release.checks = false;
    const { container } = render(<Form initial={[reason("1", "Node 24 gets security fixes"), reason("2", "Node 24 is fast", 52)]} />);
    settle();
    expect(container.textContent).not.toMatch(/watch/i);
    expect(screen.getByText("Linked to P-0052, true until 30 April 2028")).toBeTruthy();
    press("Unlink P-0052");
    expect(sent().reasons).toEqual([{ text: "Node 24 gets security fixes" }, { text: "Node 24 is fast" }]);
  });

  it("links a reason from the picker, and adds one from a premise", () => {
    search.items = [{ number: 60, statement: "Node 20 gets security fixes", answer: "NO_LONGER", changedOn: "2026-04-30T00:00:00.000Z", seenOn: null }, { number: 52, statement: "Node 24 gets security fixes", answer: "HOLDS", changedOn: null, seenOn: null }];
    search.total = 2;
    render(<Form initial={[reason("1", "We know it well")]} />);
    settle();
    press("Link a public premise to reason 1");
    act(() => { vi.runOnlyPendingTimers(); });
    expect(document.activeElement).toBe(screen.getByLabelText("Search public premises"));
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /P-0060 · No longer true since 30 April 2026/ }));
    settle();
    expect(sent().reasons).toEqual([{ text: "We know it well", premise: 60 }]);
    expect(screen.getByText(/Node 20 no longer gets/, { selector: "strong" })).toBeTruthy();
    press("Add a reason from a public premise");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /P-0060 · Already linked/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /P-0052 · Still true/ }));
    expect(sent().reasons).toEqual([{ text: "We know it well", premise: 60 }, { text: "Node 24 gets security fixes", premise: 52 }]);
  });

  it("does not offer a premise that another reason is linked to", () => {
    render(<Form initial={[reason("1", "Node 24 is supported", 52), reason("2", "Node 24 is fast")]} />);
    settle();
    expect(screen.queryByText(/^Watch this/)).toBeNull();
  });

  it("links the reason when the person relies on it anyway", () => {
    render(<Form initial={[reason("1", "Node 20 gets security fixes")]} />);
    settle();
    press("Rely on it anyway");
    fireEvent.change(screen.getByLabelText(/^Why is it/), { target: { value: "Until March" } });
    press("Save");
    expect(sent()).toEqual({ reasons: [{ text: "Node 20 gets security fixes", premise: 60, relyNote: "Until March" }], premiseAnswers: [] });
  });

  it("gives a linked reason its notice when the premise stopped being true, whatever its words", () => {
    render(<Form initial={[reason("1", "The runtime is supported", 60)]} />);
    settle();
    expect(screen.getByText(/Node 20 no longer gets/, { selector: "strong" })).toBeTruthy();
    press("Unlink P-0060");
    settle();
    expect(screen.queryByText(/Node 20 no longer gets/, { selector: "strong" })).toBeNull();
  });
});

describe("premisePayload", () => {
  it("sends answers from other fields, and a second premise of a reason, beside the reasons", () => {
    expect(premisePayload([reason("1", "Node 24, not Earmark", 52), reason("2", "  ")], "new", [
      { number: 67, fieldId: "new-reason-1", answer: "RELIED", note: "For now" },
      { number: 60, fieldId: "title", answer: "RELIED", note: "Until March" },
      { number: 31, fieldId: "title", answer: "NOT_ABOUT" },
    ])).toEqual({
      reasons: [{ text: "Node 24, not Earmark", premise: 52 }],
      premiseAnswers: [
        { number: 67, answer: "RELIED", note: "For now" },
        { number: 60, answer: "RELIED", note: "Until March" },
        { number: 31, answer: "NOT_ABOUT" },
      ],
    });
  });
});
