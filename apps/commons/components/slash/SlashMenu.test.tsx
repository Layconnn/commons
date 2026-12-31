import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SlashPlace } from "@repo/validators/slash";

// The slash menu in a composer (real time FRD, F13, FR-48 to FR-55): the
// listbox and its keys, running commands through their routers, refusals
// that keep the text, and the "//" escape.
const W = "c000000000000000000000001";
const C = "c000000000000000000000002";
const D = "c000000000000000000000003";

const mocks = vi.hoisted(() => {
  const calls = new Map<string, ReturnType<typeof vi.fn>>();
  const fn = (path: string) => {
    if (!calls.has(path)) calls.set(path, vi.fn(async () => undefined));
    return calls.get(path)!;
  };
  return { calls, fn, push: vi.fn() };
});

vi.mock("@/lib/trpc/api-client", () => {
  // Any procedure: useMutation() → { mutateAsync }, utils.<path>.fetch/invalidate.
  const procedure = (path: string[]): unknown => new Proxy({}, {
    get: (_target, key: string) => key === "useMutation"
      ? () => ({ mutateAsync: mocks.fn(path.join(".")), isPending: false })
      : procedure([...path, key]),
  });
  const utils = (path: string[]): unknown => new Proxy(() => undefined, {
    get: (_target, key: string) => (key === "fetch" || key === "invalidate" ? mocks.fn(`utils.${path.join(".")}.${key}`) : utils([...path, key])),
  });
  return { trpc: new Proxy({}, { get: (_target, key: string) => (key === "useUtils" ? () => utils([]) : procedure([key])) }) };
});
vi.mock("@/hooks/useScheduling", () => ({
  useReminderActions: () => ({ create: { mutateAsync: mocks.fn("reminder.create") } }),
  useScheduleActions: () => ({ create: { mutateAsync: mocks.fn("schedule.create") } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/components/poll/PollDialog", () => ({
  PollDialog: ({ initial, onPosted }: { initial?: { question: string; options: string[] }; onPosted?: () => void }) => <div data-testid="poll-dialog">{initial?.question} | {initial?.options.join(", ")}<button type="button" onClick={onPosted}>Post poll</button></div>,
}));

import { SlashMenu } from "./SlashMenu";

// A composer like the real ones: its value is read synchronously on submit
// (react-hook-form), and in a conversation Enter sends.
function Composer({ place = "channel", onSend, onRan = () => undefined }: { place?: SlashPlace; onSend: (text: string) => void; onRan?: () => void }) {
  const [text, setText] = useState("");
  const value = useRef("");
  const replace = (next: string) => { value.current = next; setText(next); };
  return <form onSubmit={(event) => { event.preventDefault(); onSend(value.current); }}>
    <textarea aria-label="Message" value={text} onChange={(event) => replace(event.target.value)}
      onKeyDown={(event) => { if (place !== "discussion" && event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSend(value.current); } }} />
    <SlashMenu workspaceId={W} place={place} {...(place === "discussion" ? { discussionId: D } : { conversationId: C })} text={text} onReplace={replace} onRan={() => { replace(""); onRan(); }} />
    <button type="submit">Send</button>
  </form>;
}

const field = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const alertText = () => document.querySelector("p[role=alert]")?.textContent ?? null;

beforeEach(() => {
  mocks.calls.clear();
  mocks.push.mockReset();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the command menu (FR-48)", { timeout: 20_000 }, () => {
  it("lists the commands here as a listbox the field points at, filtered by prefix", async () => {
    const user = userEvent.setup();
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/");
    const list = await screen.findByRole("listbox", { name: "Slash commands" });
    expect(within(list).getAllByRole("option").length).toBe(13);
    expect(field().getAttribute("aria-controls")).toBe(list.id);
    expect(field().getAttribute("aria-activedescendant")).toBe(within(list).getAllByRole("option")[0]!.id);
    await user.keyboard("d");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringContaining("/decide"), expect.stringContaining("/dnd"),
    ]);
  });

  it("moves with Up and Down, completes with Tab or Enter, and closes with Esc", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    await user.click(field());
    await user.keyboard("/d");
    const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options()[0]!.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(options()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(field().getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    await user.keyboard("{ArrowUp}{Tab}");
    expect(field().value).toBe("/decide ");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(field());
    await user.keyboard("/to{Enter}");
    expect(field().value).toBe("/topic ");
    await user.clear(field());
    await user.keyboard("/sh{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field().value).toBe("/sh");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not offer channel commands in direct messages, or /me in discussions", async () => {
    const user = userEvent.setup();
    render(<Composer place="direct" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/t");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("No command named /t. Type /help to see commands.")).toBeTruthy();
  });
});

describe("running commands", { timeout: 20_000 }, () => {
  it("/decide posts through slash.decide, clears the composer and links the decision (FR-49)", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    mocks.fn("slash.decide").mockResolvedValue({ decisionId: "c000000000000000000000009", messageId: "c000000000000000000000010" });
    render(<Composer onSend={onSend} />);
    await user.click(field());
    await user.keyboard("/decide Ship the beta?{Enter}");
    await waitFor(() => expect(mocks.fn("slash.decide")).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: W, conversationId: C, question: "Ship the beta?", clientNonce: expect.any(String) })));
    expect(await screen.findByText("Decision proposed.", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open decision" }).getAttribute("href")).toBe(`/workspace/${W}/decisions/c000000000000000000000009`);
    expect(field().value).toBe("");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("/decide alone opens the dialog, which proposes from a discussion", async () => {
    const user = userEvent.setup();
    mocks.fn("slash.decide").mockResolvedValue({ decisionId: "c000000000000000000000009", messageId: null });
    render(<Composer place="discussion" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/decide{Enter}");
    // Enter completed the name; Enter again runs it.
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Propose a decision" });
    await user.type(within(dialog).getByRole("textbox", { name: "Question" }), "Adopt the new pricing?");
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));
    await waitFor(() => expect(mocks.fn("slash.decide")).toHaveBeenCalledWith(expect.objectContaining({ discussionId: D, question: "Adopt the new pricing?" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("refuses unknown commands and commands not here: nothing is sent and the text stays (FR-55)", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Composer place="direct" onSend={onSend} />);
    await user.click(field());
    await user.keyboard("/foo bar{Enter}");
    expect(alertText()).toBe("No command named /foo. Type /help to see commands.");
    expect(field().value).toBe("/foo bar");
    await user.clear(field());
    await user.keyboard("/topic Q1");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(alertText()).toBe("/topic works in channels.");
    expect(field().value).toBe("/topic Q1");
    expect(onSend).not.toHaveBeenCalled();
    // Typing something else clears the refusal.
    await user.type(field(), "!");
    expect(alertText()).toBeNull();
  });

  it("sends //text as /text, and /shrug through the composer's own send (FR-52, FR-55)", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    await user.click(field());
    await user.keyboard("//etc/hosts is wrong{Enter}");
    expect(onSend).toHaveBeenLastCalledWith("/etc/hosts is wrong");
    await user.clear(field());
    await user.keyboard("/shrug no idea");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith("no idea ¯\\_(ツ)_/¯");
  });

  it("/me posts an action message", async () => {
    const user = userEvent.setup();
    render(<Composer place="direct" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/me is reviewing the deck{Enter}");
    await waitFor(() => expect(mocks.fn("message.send")).toHaveBeenCalledWith(expect.objectContaining({ conversationId: C, body: "is reviewing the deck", kind: "ME" })));
    await waitFor(() => expect(field().value).toBe(""));
  });

  it("/remind me sets a reminder and confirms the exact time (FR-51)", async () => {
    const user = userEvent.setup();
    mocks.fn("reminder.create").mockImplementation(async (input: { remindAt: Date }) => ({ remindAt: input.remindAt }));
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/remind me in 20 minutes stand up{Enter}");
    await waitFor(() => expect(mocks.fn("reminder.create")).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: W, note: "stand up", remindAt: expect.any(Date) })));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Reminder set for .+\. View reminders$/);
  });

  it("/remind with an unclear time opens the picker with the text kept", async () => {
    const user = userEvent.setup();
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/remind me next-ish Friday call Ada{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Set a reminder" });
    expect(within(dialog).getByText("We couldn't read \"next-ish Friday call Ada\". Pick a time.")).toBeTruthy();
    expect((within(dialog).getByRole("textbox", { name: "Remind me about" }) as HTMLTextAreaElement).value).toBe("next-ish Friday call Ada");
    expect(field().value).toBe("/remind me next-ish Friday call Ada");
  });

  it("/remind #channel schedules a message to a channel the member is in", async () => {
    const user = userEvent.setup();
    mocks.fn("utils.conversation.list.fetch").mockResolvedValue([{ id: "c000000000000000000000020", kind: "PUBLIC_CHANNEL", name: "design" }]);
    mocks.fn("schedule.create").mockImplementation(async (input: { sendAt: Date }) => ({ sendAt: input.sendAt }));
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/remind #design tomorrow at 9 demo day{Enter}");
    await waitFor(() => expect(mocks.fn("schedule.create")).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "c000000000000000000000020", body: "demo day" })));
    expect((await screen.findByRole("status")).textContent).toContain("Scheduled for #design on");
  });

  it("/poll opens the poll dialog prefilled, and posting it clears the composer (FR-50)", async () => {
    const user = userEvent.setup();
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/poll Lunch? | Pizza | Salad{Enter}");
    expect((await screen.findByTestId("poll-dialog")).textContent).toBe("Lunch? | Pizza, SaladPost poll");
    expect(field().value).toBe("/poll Lunch? | Pizza | Salad");
    await user.click(screen.getByRole("button", { name: "Post poll" }));
    await waitFor(() => expect(field().value).toBe(""));
  });

  it("/topic, /invite, /mute and /leave call the channel routers (FR-53)", async () => {
    const user = userEvent.setup();
    mocks.fn("utils.workspace.searchMentionMembers.fetch").mockImplementation(async ({ query }: { query: string }) => [{ id: query === "ada" ? "c000000000000000000000031" : "c000000000000000000000032", username: query, name: query === "ada" ? "Ada Lovelace" : "Sam Okafor" }]);
    mocks.fn("utils.conversation.get.fetch").mockResolvedValue({ notifyLevel: "MENTIONS", label: "#design" });
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/topic Q1 planning{Enter}");
    await waitFor(() => expect(mocks.fn("channel.update")).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, topic: "Q1 planning" }));
    await user.keyboard("/invite @ada @sam{Enter}");
    await waitFor(() => expect(mocks.fn("channel.addMembers")).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, userIds: ["c000000000000000000000031", "c000000000000000000000032"] }));
    expect(await screen.findByText("Added Ada Lovelace and Sam Okafor.")).toBeTruthy();
    await user.keyboard("/mute{Enter}");
    await waitFor(() => expect(mocks.fn("conversation.setNotifyLevel")).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, level: "NOTHING" }));
    await user.keyboard("/leave{Enter}");
    await waitFor(() => expect(mocks.fn("channel.leave")).toHaveBeenCalledWith({ workspaceId: W, conversationId: C }));
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}`);
  });

  it("explains a refusal from the server and keeps the text", async () => {
    const user = userEvent.setup();
    mocks.fn("channel.leave").mockRejectedValue({ message: "You can't leave #general.", data: { code: "BAD_REQUEST" } });
    render(<Composer onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/leave{Enter}");
    await waitFor(() => expect(alertText()).toBe("You can't leave #general."));
    expect(field().value).toBe("/leave");
  });

  it("/status, /away and /dnd set presence (FR-54)", async () => {
    const user = userEvent.setup();
    mocks.fn("utils.auth.me.fetch").mockResolvedValue({ id: "c000000000000000000000040" });
    mocks.fn("utils.presence.statuses.fetch").mockResolvedValue([{ userId: "c000000000000000000000040", setAway: true }]);
    render(<Composer place="discussion" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/status 🌴 On leave{Enter}");
    await waitFor(() => expect(mocks.fn("presence.setStatus")).toHaveBeenCalledWith(expect.objectContaining({ emoji: "🌴", text: "On leave", clearAfter: "today" })));
    await user.keyboard("/away{Enter}");
    await waitFor(() => expect(mocks.fn("presence.setAway")).toHaveBeenCalledWith({ away: false }));
    expect(await screen.findByText("You're back. Others see you as active.")).toBeTruthy();
    await user.keyboard("/dnd 1h{Enter}");
    await waitFor(() => expect(mocks.fn("presence.setDnd")).toHaveBeenCalledWith({ until: expect.any(Date) }));
  });

  it("/help opens a dialog with every command and its examples", async () => {
    const user = userEvent.setup();
    render(<Composer place="direct" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/help{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Slash commands" });
    expect(within(dialog).getByText("/remind me|#channel <when> <what>")).toBeTruthy();
    expect(within(dialog).getByText("/remind me tomorrow at 9 review the deck", { exact: false })).toBeTruthy();
    expect(within(dialog).getAllByText("Not available in direct messages").length).toBe(4);
  });

  it("leaves Enter alone in a discussion unless the text is a complete command", async () => {
    const user = userEvent.setup();
    render(<Composer place="discussion" onSend={vi.fn()} />);
    await user.click(field());
    await user.keyboard("/path/to/file{Enter}x");
    expect(field().value).toBe("/path/to/file\nx");
    expect(alertText()).toBeNull();
  });
});
