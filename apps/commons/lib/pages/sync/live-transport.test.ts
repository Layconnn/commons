import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";

import { fromBase64, toBase64 } from "../base64";
import { open, seal } from "../crypto";
import { POLL_MS } from "../limits";
import { decodeAwarenessUpdate, pageAwareness, resetPageAwarenessForTests } from "./awareness";
import { createLiveTransport, LIMITED_AFTER_MS, LiveTransport, SAFETY_MS } from "./live-transport";
import { createTransport, type DocChannelMessage, type RemoteChange } from "./transport";

// The live relay (knowledge TDD, Document sync protocol, steps 3 and 4;
// FR-52, FR-55, FR-56, FR-58, NFR-10, NFR-11).

const KEY = new Uint8Array(32).fill(7);
const PAGE = "cp00000000000000000000001";
const me = { id: "cu_me", name: "Me", color: "#000000" };
const session = { pageId: PAGE, canEdit: true, transport: "local" as const, key: toBase64(KEY), user: me };

function channel(ready = true) {
  const listeners = new Set<(message: DocChannelMessage) => void>();
  const published: { name: string; data: string }[] = [];
  return {
    ready,
    published,
    publish: vi.fn(async (name: string, data: string) => { published.push({ name, data }); return true; }),
    subscribe: (listener: (message: DocChannelMessage) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit: (message: DocChannelMessage) => { for (const listener of listeners) listener(message); },
    get listeners() { return listeners.size; },
  };
}

function setup(options: { ready?: boolean; seq?: number } = {}) {
  let seq = options.seq ?? 3;
  const live = channel(options.ready ?? true);
  const pull = vi.fn(async (after: number) => ({ kind: "updates" as const, seq: after, updates: [] as { seq: number; update: string }[] }));
  const received: RemoteChange[] = [];
  const transport = new LiveTransport(session, { pull, getSeq: () => seq, channel: live, isVisible: () => true });
  transport.start((change) => { received.push(change); if (change.type === "update") seq = change.seq; });
  return { live, pull, received, transport, setSeq: (value: number) => { seq = value; } };
}

const u = async (seq: number, bytes: Uint8Array, extra: Record<string, unknown> = {}) => JSON.stringify({ t: "u", seq, data: await seal(KEY, bytes), ...extra });

beforeEach(() => resetPageAwarenessForTests());
afterEach(() => vi.useRealTimers());

describe("LiveTransport: document changes", () => {
  it("applies the server's sealed changes in order and skips what the tab has", async () => {
    const { live, received, transport } = setup();
    live.emit({ name: "u", data: await u(4, new Uint8Array([4])), clientId: null });
    live.emit({ name: "u", data: await u(5, new Uint8Array([5])) });
    live.emit({ name: "u", data: await u(5, new Uint8Array([5])) });
    await transport.settled();
    expect(received).toEqual([{ type: "update", seq: 4, update: new Uint8Array([4]) }, { type: "update", seq: 5, update: new Uint8Array([5]) }]);
    transport.stop();
  });

  it("ignores changes a browser published (FR-56) and anything malformed", async () => {
    const { live, received, transport, pull } = setup();
    live.emit({ name: "u", data: await u(4, new Uint8Array([4])), clientId: "cu_mallory" });
    live.emit({ name: "u", data: "not json" });
    live.emit({ name: "u", data: JSON.stringify({ t: "x" }) });
    await transport.settled();
    expect(received).toEqual([]);
    expect(pull).not.toHaveBeenCalled();
    transport.stop();
  });

  it("pulls big changes and ones it can't open", async () => {
    const { live, transport, pull, received } = setup();
    pull.mockResolvedValueOnce({ kind: "updates", seq: 4, updates: [{ seq: 4, update: toBase64(new Uint8Array([9])) }] });
    live.emit({ name: "u", data: JSON.stringify({ t: "u", seq: 4, big: true }) });
    await transport.settled();
    await Promise.resolve();
    expect(pull).toHaveBeenCalledWith(3);
    expect(received).toEqual([{ type: "update", seq: 4, update: new Uint8Array([9]) }]);
    const wrong = await seal(new Uint8Array(32).fill(1), new Uint8Array([1]));
    live.emit({ name: "u", data: JSON.stringify({ t: "u", seq: 5, data: wrong }) });
    await transport.settled();
    expect(pull).toHaveBeenCalledTimes(2);
    transport.stop();
  });
});

describe("LiveTransport: catching up and the fallback (FR-55, FR-58)", () => {
  it("pulls when the channel becomes ready, and slowly while it works", async () => {
    vi.useFakeTimers();
    const { live, pull, transport } = setup({ ready: false });
    live.ready = true;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(pull).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(pull).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SAFETY_MS);
    expect(pull).toHaveBeenCalledTimes(2);
    transport.stop();
  });

  it("polls every POLL_MS while the channel is down and says live editing is limited", async () => {
    vi.useFakeTimers();
    const { live, pull, transport } = setup();
    const presence = pageAwareness(PAGE);
    live.ready = false;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(presence.snapshot().limited).toBe(false);
    // Down since the first tick: limited once LIMITED_AFTER_MS has passed.
    const ticks = Math.ceil(LIMITED_AFTER_MS / POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS * ticks);
    expect(pull).toHaveBeenCalledTimes(1 + ticks);
    expect(presence.snapshot().limited).toBe(true);
    live.ready = true;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(presence.snapshot().limited).toBe(false);
    // Back: one catch-up pull, then none until the safety pull.
    expect(pull).toHaveBeenCalledTimes(2 + ticks);
    transport.stop();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(pull).toHaveBeenCalledTimes(2 + ticks);
  });

  it("pulls when the browser comes back online", async () => {
    const { pull, transport } = setup();
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    expect(pull).toHaveBeenCalledTimes(1);
    transport.stop();
    window.dispatchEvent(new Event("online"));
    expect(pull).toHaveBeenCalledTimes(1);
  });
});

describe("LiveTransport: cursors", () => {
  it("publishes this tab's awareness sealed, and applies others' only from the member they name", async () => {
    const { live, transport, received } = setup();
    const doc = new Y.Doc();
    const presence = pageAwareness(PAGE);
    presence.bind(doc);
    await vi.waitFor(() => expect(live.published.length).toBeGreaterThan(0));
    const sent = JSON.parse(live.published[0]!.data) as { t: string; data: string };
    expect(live.published[0]!.name).toBe("a");
    expect(sent.t).toBe("a");
    const [entry] = decodeAwarenessUpdate(await open(KEY, sent.data))!;
    expect(entry!.state).toMatchObject({ user: me, mode: "edit" });

    const other = new Awareness(new Y.Doc());
    other.setLocalState({ user: { id: "cu_ada", name: "Ada", color: "#000000" }, mode: "edit" });
    const data = JSON.stringify({ t: "a", data: await seal(KEY, encodeAwarenessUpdate(other, [other.clientID])) });
    live.emit({ name: "a", data, clientId: "cu_sam" });
    live.emit({ name: "a", data, clientId: null });
    await transport.settled();
    expect(presence.snapshot().people).toEqual([]);
    live.emit({ name: "a", data, clientId: "cu_ada" });
    await transport.settled();
    expect(presence.snapshot().people.map((person) => person.name)).toEqual(["Ada"]);
    expect(received.filter((change) => change.type === "awareness")).toHaveLength(1);

    // Leaving tells the others at once.
    const before = live.published.length;
    transport.stop();
    await vi.waitFor(() => expect(live.published.length).toBe(before + 1));
    const last = JSON.parse(live.published[before]!.data) as { data: string };
    expect(decodeAwarenessUpdate(await open(KEY, last.data))![0]!.state).toBeNull();
    expect(live.listeners).toBe(0);
    other.destroy();
    presence.unbind(doc);
  });

  it("joins as viewing without edit access", async () => {
    const live = channel();
    const transport = new LiveTransport({ ...session, canEdit: false }, { pull: vi.fn(), getSeq: () => 0, channel: live });
    transport.start(() => undefined);
    const presence = pageAwareness(PAGE);
    const awareness = presence.bind(new Y.Doc());
    expect(awareness.getLocalState()).toMatchObject({ mode: "view" });
    transport.stop();
    expect(fromBase64(session.key)).toEqual(KEY);
  });
});

describe("createLiveTransport", () => {
  it("relays when live updates are on, and polls otherwise", () => {
    const deps = { pull: vi.fn(), getSeq: () => 0 };
    expect(createLiveTransport(session, { ...deps, channel: channel() }).kind).toBe("local");
    expect(createLiveTransport({ ...session, transport: "ably" }, { ...deps, channel: channel() }).kind).toBe("ably");
    expect(createLiveTransport(session, { ...deps, channel: null }).kind).toBe("poll");
    expect(createTransport(session, { ...deps, channel: channel() }).kind).toBe("local");
    expect(createTransport({ ...session, transport: "poll" }, { ...deps, channel: channel() }).kind).toBe("poll");
  });
});
