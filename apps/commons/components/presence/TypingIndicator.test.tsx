import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const W = "c000000000000000000000001";
const C = "c000000000000000000000002";
const mocks = vi.hoisted(() => ({
  listeners: [] as Array<(notice: Record<string, unknown>) => void>,
  conversation: { kind: "GROUP", participants: [{ id: "ada", label: "Ada" }, { id: "sam", label: "Sam" }, { id: "lin", label: "Lin" }] } as unknown,
  typing: vi.fn(),
}));

vi.mock("@/components/live/LiveProvider", () => ({
  useLiveNotices: (listener: (notice: Record<string, unknown>) => void) => { mocks.listeners.push(listener); },
  useLiveConnection: () => null,
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ client: { presence: { typing: { mutate: mocks.typing } } } }),
    conversation: { get: { useQuery: () => ({ data: mocks.conversation }) } },
    channel: { members: { useQuery: () => ({ data: undefined }) } },
  },
}));

import { useTypingEmitter } from "@/hooks/useTypingEmitter";
import { TypingIndicator } from "./TypingIndicator";

// Only the latest render's listener matters (useLiveNotices keeps the latest).
const send = (notice: Record<string, unknown>) => act(() => { mocks.listeners.at(-1)?.({ w: W, at: 1, ...notice }); });
const line = () => screen.getByTestId("typing-indicator").textContent;

describe("TypingIndicator (FR-33)", () => {
  beforeEach(() => { vi.useFakeTimers(); mocks.listeners = []; });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("shows who is typing in this conversation, never the viewer, and is not a live region", () => {
    render(<TypingIndicator workspaceId={W} conversationId={C} viewerId="me" />);
    expect(line()).toBe("");
    send({ k: "typing", t: C, by: "me" });
    send({ k: "typing", t: "c000000000000000000000009", by: "sam" });
    expect(line()).toBe("");
    send({ k: "typing", t: C, by: "ada" });
    expect(line()).toBe("Ada is typing…");
    send({ k: "typing", t: C, by: "sam" });
    expect(line()).toBe("Ada and Sam are typing…");
    send({ k: "typing", t: C, by: "lin" });
    expect(line()).toBe("Several people are typing…");
    // Typing is never announced (NFR-4).
    expect(screen.getByTestId("typing-indicator").closest("[aria-live]")).toBeNull();
  });

  it("clears 6 seconds after the last notice, and at once when their message arrives", () => {
    render(<TypingIndicator workspaceId={W} conversationId={C} viewerId="me" />);
    send({ k: "typing", t: C, by: "ada" });
    act(() => { vi.advanceTimersByTime(3_000); });
    send({ k: "typing", t: C, by: "ada" });
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(line()).toBe("Ada is typing…");
    act(() => { vi.advanceTimersByTime(1_100); });
    expect(line()).toBe("");
    send({ k: "typing", t: C, by: "sam" });
    send({ k: "message.created", t: C, by: "sam" });
    expect(line()).toBe("");
  });
});

describe("useTypingEmitter (FR-33, NFR-10)", () => {
  beforeEach(() => { vi.useFakeTimers(); mocks.typing.mockReset().mockResolvedValue({ sent: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it("sends at most one notice every 3 seconds while typing", () => {
    const { result } = renderHook(() => useTypingEmitter({ workspaceId: W, conversationId: C, enabled: true }));
    act(() => { result.current.onInput(); result.current.onInput(); result.current.onInput(); });
    expect(mocks.typing).toHaveBeenCalledTimes(1);
    expect(mocks.typing).toHaveBeenCalledWith({ workspaceId: W, conversationId: C });
    act(() => { vi.advanceTimersByTime(2_900); result.current.onInput(); });
    expect(mocks.typing).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(200); result.current.onInput(); });
    expect(mocks.typing).toHaveBeenCalledTimes(2);
  });

  it("starts fresh after a send, and sends nothing when disabled", () => {
    const { result, rerender } = renderHook(({ enabled }) => useTypingEmitter({ workspaceId: W, conversationId: C, enabled }), { initialProps: { enabled: true } });
    act(() => { result.current.onInput(); result.current.onSent(); result.current.onInput(); });
    expect(mocks.typing).toHaveBeenCalledTimes(2);
    rerender({ enabled: false });
    act(() => { vi.advanceTimersByTime(5_000); result.current.onInput(); });
    expect(mocks.typing).toHaveBeenCalledTimes(2);
  });
});
