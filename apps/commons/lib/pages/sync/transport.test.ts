import { afterEach, describe, expect, it, vi } from "vitest";

import { toBase64 } from "../base64";
import { changesFromPull, createTransport, PollingTransport, type RemoteChange } from "./transport";

// The polling transport (knowledge TDD, Sync transport interface; FR-58).

afterEach(() => vi.useRealTimers());

describe("changesFromPull", () => {
  it("turns updates and resets into remote changes", () => {
    expect(changesFromPull({ kind: "updates", seq: 3, updates: [{ seq: 2, update: toBase64(new Uint8Array([1])) }, { seq: 3, update: toBase64(new Uint8Array([2])) }] }))
      .toEqual([{ type: "update", seq: 2, update: new Uint8Array([1]) }, { type: "update", seq: 3, update: new Uint8Array([2]) }]);
    expect(changesFromPull({ kind: "reset", seq: 9, state: toBase64(new Uint8Array([7])) })).toEqual([{ type: "reset", seq: 9, state: new Uint8Array([7]) }]);
  });
});

describe("PollingTransport", () => {
  it("pulls from the known seq every interval while visible, one pull at a time", async () => {
    vi.useFakeTimers();
    let seq = 4;
    const pull = vi.fn(async (after: number) => ({ kind: "updates" as const, seq: after + 1, updates: [{ seq: after + 1, update: toBase64(new Uint8Array([after])) }] }));
    const received: RemoteChange[] = [];
    const transport = new PollingTransport({ pull, getSeq: () => seq, isVisible: () => true, intervalMs: 1000 });
    transport.start((change) => { received.push(change); if (change.type === "update") seq = change.seq; });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pull).toHaveBeenNthCalledWith(1, 4);
    expect(pull).toHaveBeenNthCalledWith(2, 5);
    expect(received.map((change) => change.type === "update" && change.seq)).toEqual([5, 6]);
    transport.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(pull).toHaveBeenCalledTimes(2);
  });

  it("does not pull while hidden and survives a failed pull", async () => {
    vi.useFakeTimers();
    let visible = false;
    const pull = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ kind: "updates", seq: 1, updates: [] });
    const transport = new PollingTransport({ pull, getSeq: () => 0, isVisible: () => visible, intervalMs: 500 });
    transport.start(() => undefined);
    await vi.advanceTimersByTimeAsync(1500);
    expect(pull).not.toHaveBeenCalled();
    visible = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(pull).toHaveBeenCalledTimes(2);
    transport.stop();
  });
});

describe("createTransport", () => {
  it("polls when live updates are off or the page channel is missing", () => {
    const deps = { pull: vi.fn(), getSeq: () => 0 };
    expect(createTransport({ transport: "poll", key: "", user: { id: "u", name: "U", color: "#000" } }, deps).kind).toBe("poll");
    expect(createTransport({ transport: "ably", key: "", user: { id: "u", name: "U", color: "#000" } }, { ...deps, channel: null }).kind).toBe("poll");
  });
});
