import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MarkdownField } from "@/components/common/MarkdownField";
import { FieldNotices, PremiseAnnouncer } from "./FieldNotices";
import { PremiseNotice } from "./PremiseNotice";
import { SAMPLE_ENTRIES, sampleMatch } from "./sample";
import type { NoticeAnswer } from "./types";
import { MATCH_DELAY_MS, usePremiseNotices } from "./usePremiseNotices";
import { noticeSentence } from "./words";

const entry = (number: number) => SAMPLE_ENTRIES.find((item) => item.number === number)!;
const answers = vi.fn();
const submit = vi.fn();

// A form with a title and an outcome, as the proposal form will have.
function Form({ entries = SAMPLE_ENTRIES, match = sampleMatch, initialAnswers }: { entries?: typeof SAMPLE_ENTRIES; match?: typeof sampleMatch; initialAnswers?: Record<number, NoticeAnswer> }) {
  const [title, setTitle] = useState("");
  const [outcome, setOutcome] = useState("");
  const premises = usePremiseNotices({ fields: [{ id: "title", field: "question", text: title }, { id: "outcome", field: "outcome", text: outcome }], entries, match, initialAnswers });
  answers(premises.answers);
  return <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <label htmlFor="title">Title</label><input id="title" value={title} onChange={(event) => setTitle(event.target.value)} />
    <FieldNotices premises={premises} fieldId="title" />
    <label htmlFor="outcome">Outcome</label><MarkdownField><textarea id="outcome" value={outcome} onChange={(event) => setOutcome(event.target.value)} /></MarkdownField>
    <FieldNotices premises={premises} fieldId="outcome" />
    <PremiseAnnouncer premises={premises} />
    <button type="submit">Propose</button>
  </form>;
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const settle = () => act(() => { vi.advanceTimersByTime(MATCH_DELAY_MS); });
const write = (label: string, value: string) => { type(label, value); settle(); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const notices = () => screen.queryAllByRole("group").filter((group) => group.hasAttribute("aria-labelledby"));

beforeEach(() => { vi.useFakeTimers(); answers.mockReset(); submit.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the words of a notice", () => {
  it("follows the wording for each kind", () => {
    expect(noticeSentence(entry(60))).toBe("Node 20 no longer gets security fixes. It stopped on 30 April 2026.");
    expect(noticeSentence(entry(67))).toBe("Earmark is no longer maintained since 17 June 2026. Its author suggests MDEx.");
    expect(noticeSentence(entry(31))).toBe("Redis is no longer BSD licensed from version 7.4, since 20 March 2024. Version 7.2 and earlier keep the license.");
  });

  it("says when it was seen if no source gives the day", () => {
    expect(noticeSentence(entry(70))).toBe("TSLint is no longer maintained. Seen on 1 January 2027. The project suggests ESLint.");
  });
});

describe("a notice while writing", () => {
  it("appears after typing stops with the date, the source and the number, and goes with the words", () => {
    render(<Form />);
    type("Title", "Run the importer on Node 20");
    expect(notices()).toHaveLength(0);
    settle();
    const notice = notices()[0]!;
    expect(notice.textContent).toContain("It stopped on 30 April 2026.");
    expect(notice.textContent).toContain("P-0060");
    const link = within(notice).getByRole("link", { name: /Node.js release schedule/ });
    expect(link.getAttribute("href")).toBe(entry(60).sourceUrl);
    expect(link.getAttribute("rel")).toContain("noopener");
    write("Title", "Run the importer on Node 24");
    expect(notices()).toHaveLength(0);
  });

  it("offers a premise that still holds in no field but a reason", () => {
    render(<Form />);
    write("Outcome", "Use Node 24");
    expect(screen.queryByText(/Watch this/)).toBeNull();
  });

  it("does not take focus, is announced once, and sends nothing", () => {
    const fetcher = vi.spyOn(globalThis, "fetch");
    render(<Form />);
    const title = screen.getByLabelText("Title");
    title.focus();
    write("Title", "Node 20");
    expect(document.activeElement).toBe(title);
    const live = screen.getByRole("status");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toBe(noticeSentence(entry(60)));
    write("Title", "Node");
    expect(live.textContent).toBe("");
    write("Title", "Node 20");
    expect(notices()).toHaveLength(1);
    expect(live.textContent).toBe("");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("shows one notice for a premise, at its first place", () => {
    render(<Form />);
    type("Title", "Node 20 for the importer");
    write("Outcome", "Run it on node:20-alpine");
    expect(notices()).toHaveLength(1);
    expect(screen.getByLabelText("Title").nextElementSibling?.contains(notices()[0]!)).toBe(true);
  });

  it("shows three at most, in order, and opens the rest", () => {
    render(<Form />);
    type("Title", "Node 20, Earmark and TSLint");
    write("Outcome", "Node 18, and Redis is BSD licensed");
    const headlines = () => notices().map((notice) => notice.querySelector("strong")?.textContent);
    const firstThree = ["Node 20 no longer gets security fixes.", "Earmark is no longer maintained", "TSLint is no longer maintained."];
    expect(headlines()).toEqual(firstThree);
    press(/^2 more/);
    expect(notices()).toHaveLength(5);
    press(/^Show fewer/);
    expect(headlines()).toEqual(firstThree);
    // Answering one makes room for the next.
    fireEvent.click(within(notices()[0]!).getByRole("button", { name: "Not about this" }));
    expect(headlines()).toEqual(["Earmark is no longer maintained", "TSLint is no longer maintained.", "Node 18 no longer gets security fixes."]);
    expect(screen.getByRole("button", { name: /^1 more/ })).toBeTruthy();
  });

  it("never blocks the form", () => {
    render(<Form />);
    write("Title", "Node 20");
    const propose = screen.getByRole<HTMLButtonElement>("button", { name: "Propose" });
    expect(propose.disabled).toBe(false);
    fireEvent.click(propose);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("shows nothing without published premises, or when the matcher fails", () => {
    render(<Form entries={[]} />);
    write("Title", "Node 20");
    expect(notices()).toHaveLength(0);
    cleanup();
    render(<Form match={() => { throw new Error("broken"); }} />);
    write("Title", "Node 20");
    expect(notices()).toHaveLength(0);
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Node 20");
  });
});

describe("the three answers", () => {
  it("Change it moves the cursor to the matched words", () => {
    render(<Form />);
    write("Title", "Run on Node 20");
    press("Change it");
    const title = screen.getByLabelText<HTMLInputElement>("Title");
    expect(document.activeElement).toBe(title);
    expect(title.value.slice(title.selectionStart!, title.selectionEnd!)).toBe("Node 20");
  });

  it("Change it finds the words again after the text moved, and leaves a preview", () => {
    render(<Form />);
    write("Outcome", "Run on Node 20");
    press("Preview");
    type("Outcome", "We will run on Node 20");
    press("Change it");
    act(() => { vi.advanceTimersByTime(100); });
    const outcome = screen.getByLabelText<HTMLTextAreaElement>("Outcome");
    expect(outcome.closest("[hidden]")).toBeNull();
    expect(document.activeElement).toBe(outcome);
    expect(outcome.value.slice(outcome.selectionStart, outcome.selectionEnd)).toBe("Node 20");
  });

  it("Rely on it anyway needs a note, keeps it, and can be changed", () => {
    render(<Form />);
    write("Title", "Node 20");
    press("Rely on it anyway");
    const note = screen.getByLabelText<HTMLTextAreaElement>("Why is it still right to rely on this?");
    expect(document.activeElement).toBe(note);
    expect(note.maxLength).toBe(500);
    fireEvent.change(note, { target: { value: "   " } });
    fireEvent.keyDown(note, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Write a few words, or cancel.");
    expect(answers.mock.lastCall?.[0]).toEqual([]);
    fireEvent.change(note, { target: { value: "The customer's machines only run Node 20" } });
    fireEvent.keyDown(note, { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    expect(notices()[0]!.textContent).toContain("No longer true, and relied on anyway. You: The customer's machines only run Node 20");
    expect(answers.mock.lastCall?.[0]).toEqual([{ number: 60, fieldId: "title", answer: "RELIED", note: "The customer's machines only run Node 20" }]);
    const change = screen.getByRole("button", { name: "Change answer" });
    expect(document.activeElement).toBe(change);
    fireEvent.click(change);
    expect(answers.mock.lastCall?.[0]).toEqual([]);
    press("Rely on it anyway");
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Why is it/).value).toBe("The customer's machines only run Node 20");
  });

  it("Escape closes the note and not the dialog around it", () => {
    const outside = vi.fn();
    render(<div onKeyDown={outside}><Form /></div>);
    write("Title", "Node 20");
    press("Rely on it anyway");
    fireEvent.keyDown(screen.getByLabelText(/^Why is it/), { key: "Escape" });
    expect(outside).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/^Why is it/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rely on it anyway" }));
  });

  it("counts a note that was written when the form is sent without Save", () => {
    render(<Form />);
    write("Title", "Node 20");
    press("Rely on it anyway");
    fireEvent.change(screen.getByLabelText(/^Why is it/), { target: { value: "Until March" } });
    expect(answers.mock.lastCall?.[0]).toEqual([{ number: 60, fieldId: "title", answer: "RELIED", note: "Until March" }]);
  });

  it("Not about this hides it for this decision, and can be undone", () => {
    render(<Form />);
    write("Title", "Node 20 is the gateway");
    press("Not about this");
    expect(notices()).toHaveLength(0);
    expect(answers.mock.lastCall?.[0]).toEqual([{ number: 60, fieldId: "title", answer: "NOT_ABOUT" }]);
    write("Title", "The gateway");
    expect(answers.mock.lastCall?.[0]).toEqual([]);
    write("Title", "Node 20, the gateway");
    expect(notices()).toHaveLength(0);
    press(/^Undo/);
    expect(notices()).toHaveLength(1);
  });

  it("starts from saved answers, with the name, and does not announce them", () => {
    render(<Form initialAnswers={{ 60: { answer: "RELIED", note: "Until March", by: "Maya Okafor" } }} />);
    write("Title", "Node 20");
    expect(notices()[0]!.textContent).toContain("Maya Okafor: Until March");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(answers.mock.lastCall?.[0]).toEqual([{ number: 60, fieldId: "title", answer: "RELIED", note: "Until March" }]);
  });

  it("has no buttons for someone who may only read, and no link to an unsafe address", () => {
    render(<PremiseNotice entry={{ ...entry(60), sourceUrl: "javascript:alert(1)" }} answer={null} draft={null} onAnswer={vi.fn()} onDraft={vi.fn()} canAnswer={false} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
