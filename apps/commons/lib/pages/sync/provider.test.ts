import type { DocSession } from "@repo/validators/page-doc";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { fromBase64, toBase64 } from "../base64";
import { ERROR_COPY } from "../labels";
import { RELAY_MS_SHARED, RELAY_MS_SOLO } from "../limits";
import { DocProvider, REMOTE_ORIGIN, retryDelay, type DocProviderOptions } from "./provider";
import type { DocTransport, RemoteChange } from "./transport";

// The browser side of a page's document (knowledge TDD, Document sync
// protocol; FR-20, FR-21): batching, nonces kept across retries, Offline
// and refused states, remote changes, gaps and reloads.

afterEach(() => vi.useRealTimers());

function session(overrides: Partial<DocSession> = {}): DocSession {
  return {
    pageId: "cpage0000000000000000000", seq: 0, state: "", canEdit: true, key: "", channel: "doc:p", transport: "poll",
    user: { id: "u1", name: "Ada", color: "#0f766e" }, ...overrides,
  };
}

function fakeTransport() {
  let onRemote: (change: RemoteChange) => void = () => undefined;
  const transport: DocTransport = { kind: "poll", start: (listener) => { onRemote = listener; }, sendAwareness: () => undefined, stop: vi.fn() };
  return { transport, deliver: (change: RemoteChange) => onRemote(change) };
}

const type = (doc: Y.Doc, text: string) => doc.getText("t").insert(doc.getText("t").length, text);

function setup(options: { others?: boolean; seq?: number; canEdit?: boolean; push?: ReturnType<typeof vi.fn>; pull?: ReturnType<typeof vi.fn> } = {}) {
  const doc = new Y.Doc();
  const fake = fakeTransport();
  const push = options.push ?? vi.fn(async () => ({ seq: (options.seq ?? 0) + 1 }));
  const pull = options.pull ?? vi.fn(async () => ({ kind: "updates" as const, seq: 0, updates: [] }));
  const onReload = vi.fn();
  const beacon = vi.fn();
  const provider = new DocProvider({
    session: session({ seq: options.seq ?? 0, canEdit: options.canEdit ?? true }),
    doc, onReload, beacon,
    push: push as unknown as DocProviderOptions["push"],
    pull: pull as unknown as DocProviderOptions["pull"],
    othersPresent: () => Boolean(options.others),
    transport: () => fake.transport,
  });
  const states: string[] = [];
  provider.onState((state) => states.push(state));
  provider.start();
  return { doc, provider, push, pull, onReload, beacon, states, deliver: fake.deliver };
}

describe("DocProvider", () => {
  it("applies the session's state without sending it back", () => {
    const source = new Y.Doc();
    type(source, "hello");
    const doc = new Y.Doc();
    const push = vi.fn();
    const provider = new DocProvider({ session: session({ state: toBase64(Y.encodeStateAsUpdate(source)), seq: 3 }), doc, push, pull: vi.fn(), transport: () => fakeTransport().transport });
    provider.start();
    expect(doc.getText("t").toString()).toBe("hello");
    expect(provider.seq).toBe(3);
    expect(provider.hasUnsaved()).toBe(false);
  });

  it("batches edits for 2 seconds alone and 400 ms with others, one merged push", async () => {
    vi.useFakeTimers();
    const alone = setup();
    type(alone.doc, "a");
    type(alone.doc, "b");
    expect(alone.provider.state).toBe("saving");
    await vi.advanceTimersByTimeAsync(RELAY_MS_SOLO - 1);
    expect(alone.push).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(alone.push).toHaveBeenCalledTimes(1);
    const sent = alone.push.mock.calls[0]![0] as { update: string; nonce: string; relay: boolean };
    expect(sent.relay).toBe(false);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, fromBase64(sent.update));
    expect(copy.getText("t").toString()).toBe("ab");
    expect(alone.provider.state).toBe("saved");
    expect(alone.provider.seq).toBe(1);

    const shared = setup({ others: true });
    type(shared.doc, "c");
    await vi.advanceTimersByTimeAsync(RELAY_MS_SHARED);
    expect(shared.push).toHaveBeenCalledTimes(1);
    expect((shared.push.mock.calls[0]![0] as { relay: boolean }).relay).toBe(true);
  });

  it("flushes at once on request (blur, pagehide)", async () => {
    const { doc, provider, push } = setup();
    type(doc, "now");
    await provider.flush();
    expect(push).toHaveBeenCalledTimes(1);
    expect(provider.state).toBe("saved");
  });

  it("goes Offline after a failed push and retries the same batch with the same nonce, backing off", async () => {
    vi.useFakeTimers();
    const push = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce({ data: { code: "INTERNAL_SERVER_ERROR" }, message: "busy" })
      .mockResolvedValue({ seq: 1 });
    const { doc, provider, states } = setup({ push });
    type(doc, "x");
    await provider.flush();
    expect(provider.state).toBe("offline");
    type(doc, "y");
    await vi.advanceTimersByTimeAsync(retryDelay(1));
    expect(push).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(retryDelay(2));
    expect(push).toHaveBeenCalledTimes(3);
    const nonces = push.mock.calls.map((call) => (call[0] as { nonce: string }).nonce);
    expect(new Set(nonces).size).toBe(1);
    // The edit made while offline goes in the next batch, under a new nonce.
    await vi.advanceTimersByTimeAsync(RELAY_MS_SOLO);
    expect(push).toHaveBeenCalledTimes(4);
    expect((push.mock.calls[3]![0] as { nonce: string }).nonce).not.toBe(nonces[0]);
    expect(provider.state).toBe("saved");
    expect(states).toEqual(["saving", "offline", "saved"]);
    expect(retryDelay(1)).toBe(1000);
    expect(retryDelay(10)).toBe(30_000);
  });

  it("keeps a too-large change in the tab as Not saved and sends it again with the next edit", async () => {
    vi.useFakeTimers();
    const push = vi.fn()
      .mockRejectedValueOnce({ data: { code: "BAD_REQUEST" }, message: ERROR_COPY.tooLarge })
      .mockResolvedValue({ seq: 1 });
    const { doc, provider } = setup({ push });
    type(doc, "huge");
    await provider.flush();
    expect(provider.state).toBe("refused");
    expect(provider.problem).toBe(ERROR_COPY.tooLarge);
    expect(provider.hasUnsaved()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(push).toHaveBeenCalledTimes(1);
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(RELAY_MS_SOLO);
    expect(push).toHaveBeenCalledTimes(2);
    const second = push.mock.calls[1]![0] as { update: string; nonce: string };
    expect(second.nonce).not.toBe((push.mock.calls[0]![0] as { nonce: string }).nonce);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, fromBase64(second.update));
    expect(copy.getText("t").toString()).toBe("huge!");
    expect(provider.state).toBe("saved");
    expect(provider.problem).toBeNull();
  });

  it("reloads from the server after a change it can't follow, and stops after losing edit access", async () => {
    const conflict = setup({ push: vi.fn().mockRejectedValue({ data: { code: "CONFLICT" }, message: "Reload to continue." }) });
    type(conflict.doc, "x");
    await conflict.provider.flush();
    expect(conflict.onReload).toHaveBeenCalledWith("Reload to continue.");
    expect(conflict.provider.isClosed).toBe(true);
    expect(conflict.provider.hasUnsaved()).toBe(false);

    const lost = setup({ push: vi.fn().mockRejectedValue({ data: { code: "FORBIDDEN" }, message: "You can only read this page." }) });
    type(lost.doc, "x");
    await lost.provider.flush();
    expect(lost.provider.problem).toBe(ERROR_COPY.readOnlyNow);
    type(lost.doc, "y");
    await lost.provider.flush();
    expect(lost.push).toHaveBeenCalledTimes(1);
  });

  it("applies remote changes without echoing them, and pulls what a gap skipped", async () => {
    const other = new Y.Doc();
    const updates: Uint8Array[] = [];
    other.on("update", (update: Uint8Array) => updates.push(update));
    type(other, "one");
    type(other, " two");
    type(other, " three");
    const pull = vi.fn(async () => ({ kind: "updates" as const, seq: 3, updates: [{ seq: 2, update: toBase64(updates[1]!) }] }));
    const { doc, provider, push, deliver } = setup({ pull });
    deliver({ type: "update", seq: 1, update: updates[0]! });
    expect(doc.getText("t").toString()).toBe("one");
    deliver({ type: "update", seq: 3, update: updates[2]! });
    await vi.waitFor(() => expect(pull).toHaveBeenCalledWith(1));
    await vi.waitFor(() => expect(doc.getText("t").toString()).toBe("one two three"));
    expect(provider.seq).toBe(3);
    expect(provider.hasUnsaved()).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it("never sends for a reader, and sends the checkpoint beacon after editing", async () => {
    const reader = setup({ canEdit: false });
    type(reader.doc, "x");
    await reader.provider.flush();
    expect(reader.push).not.toHaveBeenCalled();
    reader.provider.stop();
    expect(reader.beacon).not.toHaveBeenCalled();

    const editor = setup();
    type(editor.doc, "x");
    await editor.provider.flush();
    editor.provider.stop();
    expect(editor.beacon).toHaveBeenCalledWith("cpage0000000000000000000");
  });

  it("marks remote changes with the remote origin", () => {
    const { doc, deliver } = setup();
    const origins: unknown[] = [];
    doc.on("update", (_update: Uint8Array, origin: unknown) => origins.push(origin));
    const other = new Y.Doc();
    type(other, "z");
    deliver({ type: "update", seq: 1, update: Y.encodeStateAsUpdate(other) });
    expect(origins).toEqual([REMOTE_ORIGIN]);
  });
});
