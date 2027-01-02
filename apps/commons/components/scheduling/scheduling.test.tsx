import { ChakraProvider } from "@chakra-ui/react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

// Send later, Remind me, the Scheduled and Reminders lists and the "Needs
// you" actions (real time FRD, F11, F12, FR-41 to FR-47).
const W = "c000000000000000000000001";
type MockMutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: null | { data?: { code?: string }; message?: string } };
const mutation = (): MockMutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  schedule: {} as Record<string, MockMutation>,
  reminders: {} as Record<string, MockMutation>,
  scheduled: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: () => undefined, isFetching: false },
  reminderList: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: () => undefined, isFetching: false },
}));
vi.mock("@/hooks/useScheduling", () => ({
  useScheduleActions: () => mocks.schedule,
  useReminderActions: () => mocks.reminders,
  useScheduledList: () => mocks.scheduled,
  useScheduledCount: () => ({ data: { pending: 1, failed: 1 } }),
  useReminderList: () => mocks.reminderList,
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceList: () => ({ data: { items: [{ workspaceId: W, name: "Acme" }] } }) }));

import { RemindMeItem } from "./RemindMeItem";
import { ReminderNeedActions } from "./ReminderNeedActions";
import { RemindersList } from "./RemindersList";
import { ScheduledList } from "./ScheduledList";
import { SendLaterButton } from "./SendLaterButton";

const wrap = (node: React.ReactNode) => <ChakraProvider value={uiSystem}>{node}</ChakraProvider>;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.schedule = { create: mutation(), edit: mutation(), sendNow: mutation(), cancel: mutation() };
  mocks.reminders = { create: mutation(), edit: mutation(), done: mutation(), snooze: mutation(), remove: mutation() };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("SendLaterButton (F11, FR-41)", () => {
  it("is disabled until there is text, then schedules for the chosen preset and clears the composer", async () => {
    const user = userEvent.setup();
    const onScheduled = vi.fn();
    const { rerender } = render(wrap(<SendLaterButton workspaceId={W} target={{ conversationId: "c000000000000000000000002" }} body="  " onScheduled={onScheduled} />));
    expect((screen.getByRole("button", { name: "Send later" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(wrap(<SendLaterButton workspaceId={W} target={{ conversationId: "c000000000000000000000002" }} body="Standup notes" onScheduled={onScheduled} />));
    await user.click(screen.getByRole("button", { name: "Send later" }));
    const dialog = screen.getByRole("dialog", { name: "Send later" });
    const group = within(dialog).getByRole("group", { name: "When" });
    expect(within(group).getAllByRole("radio").map((radio) => (radio.closest("label")?.textContent ?? ""))).toEqual([
      expect.stringContaining("In 30 minutes"), expect.stringContaining("Tomorrow at 09:00"), expect.stringContaining("Next Monday at 09:00"), "Custom",
    ]);
    await user.click(within(group).getByRole("radio", { name: /Tomorrow at 09:00/ }));
    await user.click(within(dialog).getByRole("button", { name: "Schedule message" }));
    const [input, options] = mocks.schedule.create!.mutate.mock.calls[0]!;
    expect(input).toMatchObject({ workspaceId: W, conversationId: "c000000000000000000000002", body: "Standup notes" });
    expect(input.sendAt).toBeInstanceOf(Date);
    // The server answers; the composer clears and says when.
    act(() => options.onSuccess({ sendAt: input.sendAt }));
    expect(onScheduled).toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/^Scheduled for .+\. View scheduled$/);
    expect(screen.getByRole("link", { name: "View scheduled" }).getAttribute("href")).toBe("/scheduled");
  });

  it("refuses a custom time under 2 minutes ahead without calling the server", async () => {
    const user = userEvent.setup();
    render(wrap(<SendLaterButton workspaceId={W} target={{ discussionId: "c000000000000000000000003", parentCommentId: null }} body="Hi" onScheduled={() => undefined} />));
    await user.click(screen.getByRole("button", { name: "Send later" }));
    const dialog = screen.getByRole("dialog", { name: "Send later" });
    await user.click(within(dialog).getByRole("radio", { name: "Custom" }));
    const field = within(dialog).getByLabelText("Date and time");
    const soon = new Date(Date.now() + 30_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    fireEvent.change(field, { target: { value: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:${pad(soon.getMinutes())}` } });
    await user.click(within(dialog).getByRole("button", { name: "Schedule message" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Pick a time at least 2 minutes from now.");
    expect(mocks.schedule.create!.mutate).not.toHaveBeenCalled();
  });

  it("never submits the composer's form behind it", async () => {
    const user = userEvent.setup();
    const outer = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(wrap(<form onSubmit={outer}><SendLaterButton workspaceId={W} target={{ conversationId: "c000000000000000000000002" }} body="Hi" onScheduled={() => undefined} /></form>));
    await user.click(screen.getByRole("button", { name: "Send later" }));
    await user.click(screen.getByRole("button", { name: "Schedule message" }));
    expect(mocks.schedule.create!.mutate).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("RemindMeItem (F12, FR-45)", () => {
  it("sets a reminder with a note and confirms the time", async () => {
    const user = userEvent.setup();
    render(wrap(<RemindMeItem workspaceId={W} target={{ decisionId: "c000000000000000000000004" }} variant="button" />));
    await user.click(screen.getByRole("button", { name: "Remind me" }));
    const dialog = screen.getByRole("dialog", { name: "Remind me" });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(6);
    await user.click(within(dialog).getByRole("radio", { name: /In 3 hours/ }));
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Check the rollout");
    await user.click(within(dialog).getByRole("button", { name: "Set reminder" }));
    const [input, options] = mocks.reminders.create!.mutate.mock.calls[0]!;
    expect(input).toMatchObject({ workspaceId: W, decisionId: "c000000000000000000000004", note: "Check the rollout" });
    expect(Math.round((input.remindAt.getTime() - Date.now()) / 60_000)).toBe(180);
    act(() => options.onSuccess({ remindAt: input.remindAt }));
    expect(await screen.findByRole("dialog", { name: "Reminder set" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("about this decision");
  });

  it("shows the server's words when it refuses", async () => {
    const user = userEvent.setup();
    mocks.reminders.create!.error = { data: { code: "BAD_REQUEST" }, message: "You have 200 reminders waiting. Finish or delete one first." };
    render(wrap(<RemindMeItem workspaceId={W} target={{ messageId: "c000000000000000000000005" }} variant="button" />));
    await user.click(screen.getByRole("button", { name: "Remind me" }));
    expect(screen.getByRole("alert").textContent).toBe("You have 200 reminders waiting. Finish or delete one first.");
  });
});

const scheduledItem = (overrides: Record<string, unknown> = {}) => ({
  id: "s1", workspaceId: W, workspaceName: "Acme", body: "Release notes are up", sendAt: new Date(Date.now() + 86_400_000), timeZone: "UTC",
  status: "PENDING", failureReason: null, sentMessageId: null, sentCommentId: null, createdAt: new Date(),
  destination: { kind: "conversation", conversationId: "c000000000000000000000002", label: "#design" }, ...overrides,
});

describe("ScheduledList (FR-42, FR-44)", () => {
  it("says so when nothing is scheduled", () => {
    mocks.scheduled = { ...mocks.scheduled, data: [] };
    render(wrap(<ScheduledList />));
    expect(screen.getByText("Nothing scheduled. Use Send later next to Send.")).toBeTruthy();
  });

  it("lists pending messages with their destination and actions, and failed ones with the reason", async () => {
    const user = userEvent.setup();
    mocks.scheduled = { ...mocks.scheduled, data: [
      scheduledItem(),
      scheduledItem({ id: "s2", status: "FAILED", failureReason: "LEFT", body: "Ship it", destination: { kind: "conversation", conversationId: "c000000000000000000000006", label: "#ops" } }),
    ] };
    render(wrap(<ScheduledList />));
    const pending = screen.getByRole("table", { name: "Scheduled messages" });
    expect(within(pending).getByRole("link", { name: "#design" }).getAttribute("href")).toBe(`/workspace/${W}/c/c000000000000000000000002`);
    await chooseRowAction("Release notes are up", "Send now");
    await user.click(within(screen.getByRole("dialog", { name: "Send this message now?" })).getByRole("button", { name: "Send now" }));
    expect(mocks.schedule.sendNow!.mutate).toHaveBeenCalledWith({ scheduledId: "s1" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Close" }));
    await chooseRowAction("Release notes are up", "Cancel message");
    await user.click(within(screen.getByRole("dialog", { name: "Cancel this message?" })).getByRole("button", { name: "Cancel message" }));
    expect(mocks.schedule.cancel!.mutate).toHaveBeenCalledWith({ scheduledId: "s1" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Close" }));
    const failed = screen.getByRole("table", { name: "Messages not sent" });
    expect(within(failed).getByText("Not sent: you're no longer in #ops.")).toBeTruthy();
    expect(within(failed).getByRole("button", { name: "Copy text: Ship it" })).toBeTruthy();
    expect(within(failed).queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("edits the text and keeps the time when it is unchanged", async () => {
    const user = userEvent.setup();
    mocks.scheduled = { ...mocks.scheduled, data: [scheduledItem()] };
    render(wrap(<ScheduledList />));
    await user.click(screen.getByRole("button", { name: "Edit: Release notes are up" }));
    const dialog = screen.getByRole("dialog", { name: "Edit scheduled message" });
    const text = within(dialog).getByLabelText("Message");
    await user.clear(text);
    await user.type(text, "Release notes are live");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(mocks.schedule.edit!.mutate.mock.calls[0]![0]).toEqual({ scheduledId: "s1", body: "Release notes are live" });
  });
});

const reminderItem = (overrides: Record<string, unknown> = {}) => ({
  id: "r1", workspaceId: W, note: null, remindAt: new Date(Date.now() + 3_600_000), status: "PENDING", firedAt: null, snoozeCount: 0,
  target: { kind: "decision", id: "c000000000000000000000004" }, preview: "Use PostgreSQL", accessible: true, createdAt: new Date(), ...overrides,
});

describe("RemindersList (FR-47)", () => {
  it("shows due reminders first with Snooze, then upcoming ones, and hides text the owner can no longer see", async () => {
    const user = userEvent.setup();
    mocks.reminderList = { ...mocks.reminderList, data: [
      reminderItem(),
      reminderItem({ id: "r2", status: "FIRED", firedAt: new Date(), note: "Follow up with Ada" }),
      reminderItem({ id: "r3", target: { kind: "message", id: "c000000000000000000000007", conversationId: null }, preview: null, accessible: false }),
    ] };
    render(wrap(<RemindersList />));
    const due = screen.getByRole("table", { name: "Due reminders" });
    expect(within(due).getByText("Follow up with Ada")).toBeTruthy();
    const upcoming = screen.getByRole("table", { name: "Upcoming reminders" });
    expect(within(upcoming).getByRole("link", { name: "Use PostgreSQL" }).getAttribute("href")).toBe(`/workspace/${W}/decisions/c000000000000000000000004`);
    expect(within(upcoming).getByRole("rowheader", { name: "You no longer have access to this item." })).toBeTruthy();
    await user.click(within(upcoming).getByRole("button", { name: "Done: Use PostgreSQL" }));
    await user.click(within(screen.getByRole("dialog", { name: "Mark as done?" })).getByRole("button", { name: "Mark as done" }));
    expect(mocks.reminders.done!.mutate).toHaveBeenCalledWith({ reminderId: "r1" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Close" }));
    await chooseRowAction("Follow up with Ada", "Snooze");
    const dialog = screen.getByRole("dialog", { name: "Snooze reminder" });
    await user.click(within(dialog).getByRole("radio", { name: /1 hour/ }));
    await user.click(within(dialog).getByRole("button", { name: "Snooze" }));
    const [input] = mocks.reminders.snooze!.mutate.mock.calls[0]!;
    expect(input.reminderId).toBe("r2");
    expect(Math.round((input.until.getTime() - Date.now()) / 60_000)).toBe(60);
  });

  it("offers Snooze only once a reminder is due", async () => {
    mocks.reminderList = { ...mocks.reminderList, data: [reminderItem()] };
    render(wrap(<RemindersList />));
    await openRowMenu("Use PostgreSQL");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual(["Done", "View details", "Open", "Edit", "Delete reminder"]);
  });

  it("makes a free-standing reminder, which needs a note", async () => {
    const user = userEvent.setup();
    mocks.reminderList = { ...mocks.reminderList, data: [] };
    render(wrap(<RemindersList />));
    expect(screen.getByText("No reminders. Choose Remind me on any message, reply or decision.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New reminder" }));
    const dialog = screen.getByRole("dialog", { name: "New reminder" });
    await user.click(within(dialog).getByRole("button", { name: "Set reminder" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Write what to remind you about.");
    expect(mocks.reminders.create!.mutate).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText("What to remind you about"), "Renew the domain");
    await user.click(within(dialog).getByRole("button", { name: "Set reminder" }));
    expect(mocks.reminders.create!.mutate.mock.calls[0]![0]).toMatchObject({ workspaceId: W, note: "Renew the domain" });
  });
});

describe("ReminderNeedActions (FR-46)", () => {
  it("marks the reminder done, with an accessible name naming it", async () => {
    const user = userEvent.setup();
    render(wrap(<ReminderNeedActions reminderId="r9" title="Renew the domain" />));
    await user.click(screen.getByRole("button", { name: "Mark reminder done: Renew the domain" }));
    expect(mocks.reminders.done!.mutate).toHaveBeenCalledWith({ reminderId: "r9" });
    expect(screen.getByRole("button", { name: "Snooze reminder: Renew the domain" })).toBeTruthy();
  });
});
