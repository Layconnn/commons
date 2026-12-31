"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import type { SlashPlace } from "@repo/validators/slash";
import { schedulingError } from "@/components/scheduling/schedulingErrors";
import { formatFull, formatWhen } from "@/components/scheduling/times";
import { useReminderActions, useScheduleActions } from "@/hooks/useScheduling";
import type { RemindTarget, SlashAction } from "@/lib/slash/parse";
import { trpc } from "@/lib/trpc/api-client";

// Runs a parsed slash command (real time FRD, FR-49 to FR-54) through the
// router that owns its action, with the same permissions as the screens
// that do the same thing. Other tabs update through each feature's live
// notices (message.created, decision.proposed, presence.changed,
// reminder.changed, schedule.changed, conversation.changed).

export type SlashPlaceIds = {
  workspaceId: string;
  place: SlashPlace;
  conversationId?: string;
  discussionId?: string;
  parentCommentId?: string | null;
};

// What the composer shows after a command: a confirmation (with an optional
// link) or why nothing happened (FR-55).
export type SlashNotice = { tone: "status" | "error"; text: string; link?: { href: string; label: string } };

// A command that needs more opens a dialog (F13, step 2).
export type SlashDialog =
  | { type: "help" }
  | { type: "decide" }
  | { type: "poll"; question: string; options: string[]; key: number }
  | { type: "remind"; target: RemindTarget; unclear: string; text: string };

export type RunCallbacks = {
  // The command ran: the composer clears.
  onRan: () => void;
};

type ActionError = { message?: string; data?: { code?: string } | null } | null;

const errorText = (error: unknown, fallback: string) => schedulingError(error as ActionError, fallback) ?? fallback;

const isChannel = (kind: string) => kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";

const names = (labels: string[]) => labels.join(", ").replace(/, ([^,]*)$/, " and $1");

export function useSlashRunner(ids: SlashPlaceIds, timeZone: string) {
  const { workspaceId, conversationId, discussionId, parentCommentId } = ids;
  const router = useRouter();
  const utils = trpc.useUtils();
  const decide = trpc.slash.decide.useMutation();
  const send = trpc.message.send.useMutation();
  const createPoll = trpc.poll.create.useMutation();
  const updateChannel = trpc.channel.update.useMutation();
  const addMembers = trpc.channel.addMembers.useMutation();
  const leave = trpc.channel.leave.useMutation();
  const setNotifyLevel = trpc.conversation.setNotifyLevel.useMutation();
  const setStatus = trpc.presence.setStatus.useMutation();
  const clearStatus = trpc.presence.clearStatus.useMutation();
  const setAway = trpc.presence.setAway.useMutation();
  const setDnd = trpc.presence.setDnd.useMutation();
  const reminders = useReminderActions();
  const schedule = useScheduleActions();
  const [notice, setNotice] = useState<SlashNotice | null>(null);
  const [dialog, setDialog] = useState<SlashDialog | null>(null);
  const [pending, setPending] = useState(false);
  // One nonce per command text, so retrying the same text after a network
  // error replays instead of posting twice (NFR-12).
  const nonce = useRef<{ key: string; value: string } | null>(null);
  const nonceFor = (key: string) => {
    if (nonce.current?.key !== key) nonce.current = { key, value: crypto.randomUUID() };
    return nonce.current.value;
  };

  const placeInput = conversationId
    ? { conversationId }
    : { discussionId: discussionId!, ...(parentCommentId ? { parentCommentId } : {}) };

  const fail = (text: string) => setNotice({ tone: "error", text });
  const done = (callbacks: RunCallbacks, text: string, link?: SlashNotice["link"]) => {
    setNotice({ tone: "status", text, ...(link ? { link } : {}) });
    nonce.current = null;
    callbacks.onRan();
  };

  // Wraps one command's work: a refusal keeps the text and explains.
  const attempt = async (fallback: string, work: () => Promise<void>) => {
    setPending(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      fail(errorText(error, fallback));
    } finally {
      setPending(false);
    }
  };

  const proposeDecision = (question: string, callbacks: RunCallbacks) => attempt("The decision could not be proposed. Please try again.", async () => {
    const result = await decide.mutateAsync({ workspaceId, ...(conversationId ? { conversationId } : { discussionId: discussionId! }), question, clientNonce: nonceFor(`decide\n${question}`) });
    await utils.decision.invalidate();
    setDialog(null);
    done(callbacks, "Decision proposed.", { href: `/workspace/${workspaceId}/decisions/${result.decisionId}`, label: "Open decision" });
  });

  const remind = (target: RemindTarget, at: Date, what: string, callbacks: RunCallbacks) => attempt("The reminder could not be set. Please try again.", async () => {
    if (target.kind === "me") {
      const item = await reminders.create.mutateAsync({ workspaceId, remindAt: at, note: what });
      setDialog(null);
      done(callbacks, `Reminder set for ${formatFull(item.remindAt, timeZone)}.`, { href: "/scheduled/reminders", label: "View reminders" });
      return;
    }
    // Only channels the member is in: posting needs it (FR-41).
    const conversations = await utils.conversation.list.fetch({ workspaceId });
    const channel = conversations.find((item) => isChannel(item.kind) && item.name === target.name);
    if (!channel) { fail(`You're not in #${target.name}, or it doesn't exist.`); return; }
    const item = await schedule.create.mutateAsync({ workspaceId, conversationId: channel.id, body: what, sendAt: at, timeZone });
    setDialog(null);
    done(callbacks, `Scheduled for #${target.name} on ${formatFull(item.sendAt, timeZone)}.`, { href: "/scheduled", label: "View scheduled" });
  });

  const run = async (action: SlashAction, callbacks: RunCallbacks & { text: string; postNow?: boolean }) => {
    switch (action.type) {
      case "help":
        setNotice(null);
        setDialog({ type: "help" });
        callbacks.onRan();
        return;
      case "decide":
        if (!action.question) { setNotice(null); setDialog({ type: "decide" }); return; }
        await proposeDecision(action.question, callbacks);
        return;
      case "poll":
        // Ctrl+Enter posts a complete poll at once; otherwise the dialog opens
        // prefilled, with why it cannot post yet (FR-50).
        if (callbacks.postNow && !action.problem) {
          await attempt("The poll could not be posted. Please try again.", async () => {
            await createPoll.mutateAsync({ workspaceId, ...placeInput, question: action.question, options: action.options, multiple: false, anonymous: false, clientNonce: nonceFor(callbacks.text) });
            done(callbacks, "Poll posted.");
          });
          return;
        }
        setNotice(action.problem ? { tone: "status", text: action.problem } : null);
        setDialog({ type: "poll", question: action.question, options: action.options, key: Date.now() });
        return;
      case "remind":
        if (!action.at) { setNotice(null); setDialog({ type: "remind", target: action.target, unclear: action.unclear ?? action.what, text: action.what }); return; }
        await remind(action.target, action.at, action.what, callbacks);
        return;
      case "me":
        await attempt("Not sent. Please try again.", async () => {
          await send.mutateAsync({ workspaceId, conversationId: conversationId!, body: action.text, kind: "ME", clientNonce: nonceFor(callbacks.text) });
          setNotice(null);
          nonce.current = null;
          callbacks.onRan();
        });
        return;
      case "topic":
        await attempt("The topic could not be changed. Please try again.", async () => {
          await updateChannel.mutateAsync({ workspaceId, conversationId: conversationId!, topic: action.topic });
          await utils.conversation.get.invalidate({ workspaceId, conversationId: conversationId! });
          done(callbacks, "Topic updated.");
        });
        return;
      case "invite":
        await attempt("People could not be added. Please try again.", async () => {
          const people = await Promise.all(action.usernames.map(async (username) => {
            const matches = await utils.workspace.searchMentionMembers.fetch({ workspaceId, query: username });
            return { username, member: matches.find((member) => member.username?.toLowerCase() === username) ?? null };
          }));
          const missing = people.filter((person) => !person.member).map((person) => `@${person.username}`);
          if (missing.length) { fail(`No member named ${names(missing)} in this workspace.`); return; }
          await addMembers.mutateAsync({ workspaceId, conversationId: conversationId!, userIds: people.map((person) => person.member!.id) });
          await utils.channel.members.invalidate({ workspaceId, conversationId: conversationId! });
          done(callbacks, `Added ${names(people.map((person) => person.member!.name || `@${person.username}`))}.`);
        });
        return;
      case "leave":
        await attempt("You could not leave this channel. Please try again.", async () => {
          await leave.mutateAsync({ workspaceId, conversationId: conversationId! });
          await utils.conversation.list.invalidate({ workspaceId });
          done(callbacks, "You left the channel.");
          router.push(`/workspace/${workspaceId}`);
        });
        return;
      case "mute":
        await attempt("Notifications could not be changed. Please try again.", async () => {
          const detail = await utils.conversation.get.fetch({ workspaceId, conversationId: conversationId! });
          const muting = detail.notifyLevel !== "NOTHING";
          // Muting is "Nothing"; unmuting returns to the channel default, mentions (FR-25).
          await setNotifyLevel.mutateAsync({ workspaceId, conversationId: conversationId!, level: muting ? "NOTHING" : "MENTIONS" });
          await Promise.all([utils.conversation.get.invalidate({ workspaceId, conversationId: conversationId! }), utils.conversation.list.invalidate({ workspaceId })]);
          done(callbacks, muting ? `Muted ${detail.label}. You won't be notified about it.` : `Unmuted ${detail.label}. You'll be notified when you're mentioned.`);
        });
        return;
      case "status":
        await attempt("Your status could not be set. Please try again.", async () => {
          await setStatus.mutateAsync({ ...(action.emoji ? { emoji: action.emoji } : {}), text: action.text, clearAfter: "today", timeZone });
          done(callbacks, `Status set: ${action.emoji ? `${action.emoji} ` : ""}${action.text}. It clears at the end of today.`);
        });
        return;
      case "statusClear":
        await attempt("Your status could not be cleared. Please try again.", async () => {
          await clearStatus.mutateAsync();
          done(callbacks, "Status cleared.");
        });
        return;
      case "away":
        await attempt("Your availability could not be changed. Please try again.", async () => {
          const [viewer, statuses] = await Promise.all([utils.auth.me.fetch(), utils.presence.statuses.fetch({ workspaceId })]);
          const away = !(statuses.find((status) => status.userId === viewer.id)?.setAway ?? false);
          await setAway.mutateAsync({ away });
          done(callbacks, away ? "You're set as away." : "You're back. Others see you as active.");
        });
        return;
      case "dnd":
        await attempt("Do not disturb could not be changed. Please try again.", async () => {
          await setDnd.mutateAsync({ until: action.until });
          done(callbacks, action.until ? `Do not disturb until ${formatWhen(action.until, timeZone)}.` : "Do not disturb is off.");
        });
        return;
      case "shrug":
        // Sent by the composer itself (SlashMenu), like any message.
        return;
    }
  };

  return {
    run,
    proposeDecision,
    remind,
    notice,
    setNotice,
    dialog,
    setDialog,
    pending: pending || decide.isPending,
  };
}
