import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  create: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { message: string; data?: { code?: string } } },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/useChannels", () => ({ useChannelActions: () => ({ create: mocks.create }) }));

import { CreateChannelDialog } from "./CreateChannelDialog";
import { channelError, channelNameProblem, previewChannelName } from "./channelUI";

describe("CreateChannelDialog", () => {
  beforeEach(() => { mocks.push.mockReset(); mocks.create.mutate.mockReset(); mocks.create.error = null; });
  afterEach(() => cleanup());

  it("previews the typed name as the stored one and creates a public channel, then opens it", () => {
    const onClose = vi.fn();
    render(<CreateChannelDialog workspaceId={W} onClose={onClose} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: "Design Reviews" } });
    expect(screen.getByText("#design-reviews")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /Description/ }), { target: { value: "  Weekly crits  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(mocks.create.mutate).toHaveBeenCalledWith({ workspaceId: W, name: "design-reviews", description: "Weekly crits", visibility: "PUBLIC" }, expect.anything());
    mocks.create.mutate.mock.calls[0]![1].onSuccess({ conversationId: "c000000000000000000000002", name: "design-reviews" });
    expect(onClose).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/c/c000000000000000000000002`);
  });

  it("opens a new private channel with Add people next", () => {
    render(<CreateChannelDialog workspaceId={W} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "leads" } });
    fireEvent.click(screen.getByRole("radio", { name: /Private/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(mocks.create.mutate.mock.calls[0]![0]).toMatchObject({ visibility: "PRIVATE" });
    mocks.create.mutate.mock.calls[0]![1].onSuccess({ conversationId: "c000000000000000000000003", name: "leads" });
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/c/c000000000000000000000003?add=1`);
  });

  it("checks the name before sending and shows the server's words for a taken one", () => {
    const { rerender } = render(<CreateChannelDialog workspaceId={W} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "no!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(mocks.create.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Use letters, numbers, hyphens and underscores.");
    mocks.create.error = { message: "#design is taken. Try another name.", data: { code: "CONFLICT" } };
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "design" } });
    rerender(<CreateChannelDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("#design is taken. Try another name.");
  });
});

describe("channel words", () => {
  it("normalizes and checks names like the server", () => {
    expect(previewChannelName("  #Design Team ")).toBe("design-team");
    expect(channelNameProblem("   ")).toBe("Name the channel.");
    expect(channelNameProblem("a".repeat(81))).toBe("Use up to 80 characters.");
    expect(channelNameProblem("ok_name-2")).toBeNull();
  });

  it("uses the server's sentence for refusals and a fallback otherwise", () => {
    expect(channelError(null, "x")).toBeNull();
    expect(channelError({ message: "Only managers can create channels in this workspace.", data: { code: "FORBIDDEN" } }, "x")).toBe("Only managers can create channels in this workspace.");
    expect(channelError({ message: "[{\"code\":\"too_small\"}]", data: { code: "BAD_REQUEST" } }, "Fallback")).toBe("Fallback");
    expect(channelError({ message: "boom", data: { code: "INTERNAL_SERVER_ERROR" } }, "Fallback")).toBe("Fallback");
    expect(channelError({ message: "slow", data: { code: "TOO_MANY_REQUESTS" } }, "Fallback")).toBe("Too many changes. Wait a minute and try again.");
  });
});
