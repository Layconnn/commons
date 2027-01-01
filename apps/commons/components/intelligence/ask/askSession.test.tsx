import { describe, expect, it } from "vitest";

import type { AskAnswer } from "@repo/validators/intelligence";

import type { CommandContext } from "@/components/command/commandItems";

import { ASK_ABOUT_COMMAND_ID, askCommandItems } from "./askCommandItems";
import {
  ASK_SESSION_MAX, answerAnnouncement, appendEntry, askHref, askSessionKey, parseScopeParam, readAskSession, scopeChipLabel, writeAskSession,
  type AskEntry,
} from "./askSession";

// The Ask thread of one tab, its links and Cmd-K items (H6 FRD, F4.1, F4.5,
// FR-25, FR-31, NFR-5).

const ws = "c000000000000000000000001";
const decisionId = "c000000000000000000000002";

const answer = (overrides: Partial<AskAnswer> = {}): AskAnswer => ({
  status: "ANSWERED", paragraphs: [{ text: "We use Postgres.", cites: [1] }], followUps: [], cards: [],
  sources: [{ n: 1, type: "decision", title: "Use Postgres", place: "General · Decided", date: "2026-12-03", href: `/workspace/${ws}/decisions/${decisionId}`, author: "Ada" }],
  skippedPrivate: 0, usageId: "7", cached: false, ...overrides,
});
const entry = (n: number): AskEntry => ({ id: `e${n}`, question: `Question ${n}?`, scope: null, answer: answer(), at: new Date(2026, 11, 1, 12, n).toISOString() });

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe("the session thread (FR-31)", () => {
  it("keeps answers per workspace, newest last, up to 20, and Clear removes them", () => {
    const storage = memoryStorage();
    let entries: AskEntry[] = [];
    for (let n = 1; n <= 23; n += 1) entries = appendEntry(entries, entry(n));
    expect(entries).toHaveLength(ASK_SESSION_MAX);
    expect(entries[0]!.id).toBe("e4");
    expect(entries.at(-1)!.id).toBe("e23");
    writeAskSession(storage, ws, entries);
    expect([...storage.values.keys()]).toEqual([askSessionKey(ws)]);
    expect(readAskSession(storage, ws).map((item) => item.id)).toEqual(entries.map((item) => item.id));
    expect(readAskSession(storage, "c000000000000000000000009")).toEqual([]);
    writeAskSession(storage, ws, []);
    expect(storage.values.size).toBe(0);
  });

  it("ignores broken or foreign storage", () => {
    const storage = memoryStorage();
    storage.setItem(askSessionKey(ws), "{not json");
    expect(readAskSession(storage, ws)).toEqual([]);
    storage.setItem(askSessionKey(ws), JSON.stringify([{ id: "x" }, entry(1), "text"]));
    expect(readAskSession(storage, ws).map((item) => item.id)).toEqual(["e1"]);
    expect(readAskSession(undefined, ws)).toEqual([]);
    expect(() => writeAskSession({ setItem: () => { throw new Error("full"); }, removeItem: () => undefined }, ws, [entry(1)])).not.toThrow();
  });
});

describe("links to Ask (FR-25)", () => {
  it("fills the question and the scope, and reads the scope back", () => {
    expect(askHref(ws)).toBe(`/workspace/${ws}/ask`);
    expect(askHref(ws, { question: "  What did   we decide? " })).toBe(`/workspace/${ws}/ask?q=What+did+we+decide%3F`);
    const href = askHref(ws, { scope: { kind: "decision", id: decisionId }, label: "Use Postgres" });
    expect(href).toBe(`/workspace/${ws}/ask?scope=decision%3A${decisionId}&label=Use+Postgres`);
    expect(parseScopeParam(`decision:${decisionId}`)).toEqual({ kind: "decision", id: decisionId });
    expect(parseScopeParam(`channel:${decisionId}`)).toEqual({ kind: "channel", id: decisionId });
    for (const bad of [null, "", "decision", `task:${decisionId}`, "page:not-an-id"]) expect(parseScopeParam(bad)).toBeNull();
  });

  it("names the scope chip, with a fallback", () => {
    expect(scopeChipLabel({ kind: "page", id: decisionId }, "  Search   design ")).toBe("Search design");
    expect(scopeChipLabel({ kind: "page", id: decisionId }, null)).toBe("this page");
    expect(scopeChipLabel({ kind: "channel", id: decisionId }, "")).toBe("this channel");
  });

  it("announces an answer once, with its number of sources (NFR-5)", () => {
    expect(answerAnnouncement(answer())).toBe("Answer ready, 1 source");
    expect(answerAnnouncement(answer({ sources: [...answer().sources, { ...answer().sources[0]!, n: 2 }] }))).toBe("Answer ready, 2 sources");
    expect(answerAnnouncement(answer({ status: "NOT_FOUND", sources: [] }))).toBe("Commons doesn't have a record of that yet.");
  });
});

describe("Cmd-K items (F4.1)", () => {
  const context: CommandContext = { workspace: { id: ws, name: "Platform" }, workspaces: [] };

  it("offers Ask Commons…, and Ask Commons about a question of 3 characters or more", () => {
    expect(askCommandItems(context).map((item) => item.label)).toEqual(["Ask Commons…"]);
    expect(askCommandItems(context, "ab").map((item) => item.label)).toEqual(["Ask Commons…"]);
    const [about, open] = askCommandItems(context, "What did we decide about search?");
    expect(about).toMatchObject({ id: ASK_ABOUT_COMMAND_ID, label: "Ask Commons about “What did we decide about search?”", href: `/workspace/${ws}/ask?q=What+did+we+decide+about+search%3F` });
    expect(open).toMatchObject({ label: "Ask Commons…", href: `/workspace/${ws}/ask` });
    const long = askCommandItems(context, `Why ${"really ".repeat(20)}?`)[0]!;
    expect(long.label.length).toBeLessThan(90);
    expect(long.label).toContain("…");
  });

  it("is absent outside a workspace and when AI features are hidden (FR-4)", () => {
    expect(askCommandItems({ workspaces: [] }, "What did we decide?")).toEqual([]);
    expect(askCommandItems({ ...context, aiHidden: true }, "What did we decide?")).toEqual([]);
  });
});
