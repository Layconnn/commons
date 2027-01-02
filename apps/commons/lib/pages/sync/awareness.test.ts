import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";

import { presenceColor } from "../labels";
import { AWARENESS_MS } from "../limits";
import { acceptsAwareness, collaboratorsFrom, decodeAwarenessUpdate, PageAwareness, pageAwareness, resetPageAwarenessForTests } from "./awareness";

// Who is here and the cursors' awareness (knowledge TDD, Document sync
// protocol, step 4; FR-53, FR-54, FR-56 for cursors, NFR-10).

const ada = { id: "cu_ada", name: "Ada Lovelace", color: "#000000" };
const sam = { id: "cu_sam", name: "Sam Okoro", color: "#000000" };

// Another browser: its own document and awareness, and what it would send.
function remote(user: typeof ada, mode: "edit" | "view" = "edit") {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalState({ user, mode });
  return { doc, awareness, update: () => encodeAwarenessUpdate(awareness, [awareness.clientID]) };
}

beforeEach(() => resetPageAwarenessForTests());
afterEach(() => vi.useRealTimers());

describe("decodeAwarenessUpdate", () => {
  it("reads clients, clocks and states, and refuses anything malformed", () => {
    const other = remote(ada);
    const [entry] = decodeAwarenessUpdate(other.update())!;
    expect(entry!.clientID).toBe(other.awareness.clientID);
    expect(entry!.state).toEqual({ user: ada, mode: "edit" });
    other.awareness.setLocalState(null);
    expect(decodeAwarenessUpdate(other.update())![0]!.state).toBeNull();
    expect(decodeAwarenessUpdate(new Uint8Array([1, 2]))).toBeNull();
    expect(decodeAwarenessUpdate(new Uint8Array([1, 5, 1, 3, 0x7b, 0x7b, 0x7b]))).toBeNull();
    expect(decodeAwarenessUpdate(new Uint8Array([1, 5, 1, 2, 0x5b, 0x5d]))).toBeNull();
    expect(decodeAwarenessUpdate(new Uint8Array([0, 9]))).toBeNull();
    other.awareness.destroy();
  });
});

describe("acceptsAwareness", () => {
  const entry = (clientID: number, state: unknown) => ({ clientID, clock: 1, state: state as never });
  it("accepts states that name the sender, and clears only their own", () => {
    const owners = new Map([[7, ada.id]]);
    expect(acceptsAwareness([entry(9, { user: ada, mode: "edit" })], ada.id, owners, 1)).toBe(true);
    expect(acceptsAwareness([entry(9, { user: ada, mode: "edit" })], sam.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(7, null)], ada.id, owners, 1)).toBe(true);
    expect(acceptsAwareness([entry(7, null)], sam.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(7, { user: sam })], sam.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(1, { user: ada })], ada.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(9, { user: ada, mode: "admin" })], ada.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(9, { user: { id: ada.id } })], ada.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([], ada.id, owners, 1)).toBe(false);
    expect(acceptsAwareness([entry(9, { user: ada })], "", owners, 1)).toBe(false);
  });
});

describe("collaboratorsFrom", () => {
  it("lists everyone else once, editing wins, colours from the member id", () => {
    const states = new Map<number, never>([
      [1, { user: ada, mode: "edit" } as never],
      [2, { user: sam, mode: "view" } as never],
      [3, { user: sam, mode: "edit" } as never],
      [4, { user: { id: "cu_me", name: "Me" }, mode: "edit" } as never],
      [5, {} as never],
    ]);
    expect(collaboratorsFrom(states, 1, "cu_me")).toEqual([{ userId: sam.id, name: sam.name, color: presenceColor(sam.id), mode: "edit" }]);
    expect(collaboratorsFrom(states, 99, "cu_me").map((person) => person.name)).toEqual(["Ada Lovelace", "Sam Okoro"]);
  });
});

describe("PageAwareness", () => {
  function connected(now = () => Date.now()) {
    const doc = new Y.Doc();
    const presence = new PageAwareness("cp1", now);
    const awareness = presence.bind(doc);
    const sent: Uint8Array[] = [];
    const disconnect = presence.connect({ user: { id: "cu_me", name: "Me", color: "#000000" }, mode: "edit", send: (update) => sent.push(update) });
    return { doc, presence, awareness, sent, disconnect };
  }

  it("publishes this tab, then at most once per AWARENESS_MS", async () => {
    vi.useFakeTimers();
    const { awareness, sent, presence, doc } = connected();
    expect(sent).toHaveLength(1);
    expect(decodeAwarenessUpdate(sent[0]!)![0]!.state).toEqual({ user: { id: "cu_me", name: "Me", color: "#000000" }, mode: "edit" });
    awareness.setLocalStateField("cursor", { anchor: 1 });
    awareness.setLocalStateField("cursor", { anchor: 2 });
    awareness.setLocalStateField("cursor", { anchor: 3 });
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(AWARENESS_MS);
    expect(sent).toHaveLength(2);
    expect((decodeAwarenessUpdate(sent[1]!)![0]!.state as { cursor: unknown }).cursor).toEqual({ anchor: 3 });
    presence.unbind(doc);
  });

  it("announces this tab again when the page channel becomes ready", async () => {
    vi.useFakeTimers();
    const { sent, presence, doc } = connected();
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(AWARENESS_MS);
    presence.announce();
    expect(sent).toHaveLength(2);
    expect(decodeAwarenessUpdate(sent[1]!)![0]!.state).toMatchObject({ mode: "edit" });
    presence.unbind(doc);
  });

  it("applies others' states that name them, answers newcomers, and says who is here", async () => {
    vi.useFakeTimers();
    const { presence, sent, doc } = connected();
    await vi.advanceTimersByTimeAsync(AWARENESS_MS);
    const before = sent.length;
    const listener = vi.fn();
    presence.subscribe(listener);
    const other = remote(ada, "view");
    expect(presence.othersPresent()).toBe(false);
    expect(presence.receive(other.update(), sam.id)).toBe(false);
    expect(presence.snapshot().people).toEqual([]);
    expect(presence.receive(other.update(), ada.id)).toBe(true);
    expect(presence.othersPresent()).toBe(true);
    expect(presence.snapshot().people).toEqual([{ userId: ada.id, name: ada.name, color: presenceColor(ada.id), mode: "view" }]);
    expect(listener).toHaveBeenCalled();
    // A newcomer hears from this tab without waiting for its heartbeat.
    await vi.advanceTimersByTimeAsync(AWARENESS_MS);
    expect(sent.length).toBe(before + 1);
    // Only Ada can clear Ada.
    other.awareness.setLocalState(null);
    expect(presence.receive(other.update(), sam.id)).toBe(false);
    expect(presence.receive(other.update(), ada.id)).toBe(true);
    expect(presence.snapshot().people).toEqual([]);
    other.awareness.destroy();
    presence.unbind(doc);
  });

  it("switches to viewing, and leaving clears this tab for the others", () => {
    const { presence, awareness, sent, disconnect, doc } = connected();
    presence.setMode("view");
    expect(awareness.getLocalState()).toMatchObject({ mode: "view" });
    presence.receive(remote(ada).update(), ada.id);
    disconnect();
    const last = decodeAwarenessUpdate(sent[sent.length - 1]!)!;
    expect(last[0]!.state).toBeNull();
    expect(presence.snapshot()).toMatchObject({ people: [], connected: false });
    expect(presence.othersPresent()).toBe(false);
    expect(presence.receive(remote(ada).update(), ada.id)).toBe(false);
    presence.unbind(doc);
  });

  it("keeps the user across a new editor document and reports limited live editing", () => {
    const { presence, doc } = connected();
    const next = new Y.Doc();
    const again = presence.bind(next);
    expect(again.getLocalState()).toMatchObject({ user: { id: "cu_me" }, mode: "edit" });
    expect(presence.bind(next)).toBe(again);
    presence.unbind(doc);
    expect(presence.awareness).toBe(again);
    presence.setLimited(true);
    expect(presence.snapshot().limited).toBe(true);
    presence.unbind(next);
    expect(presence.awareness).toBeNull();
  });

  it("is one per page in the tab", () => {
    expect(pageAwareness("cp1")).toBe(pageAwareness("cp1"));
    expect(pageAwareness("cp2")).not.toBe(pageAwareness("cp1"));
  });
});
