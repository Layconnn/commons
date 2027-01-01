import type { ReminderTarget } from "@repo/validators/scheduling";

import { prisma } from "../db/prisma";
import { fullMemberWhere } from "../enterprise/membership";

// What a reminder is about, and whether its owner can still see it (real time
// FRD, F12, FR-45, FR-46). Shared by the reminders list, "Needs you" and the
// due runner. Access is checked at read time: a member who loses access to a
// private conversation, or whose item was deleted, sees "You no longer have
// access to this item." and never its text (NFR-2).

export const NO_ACCESS_COPY = "You no longer have access to this item.";
const PREVIEW_LENGTH = 140;

export type ReminderItemRef = {
  id: string;
  workspaceId: string;
  messageId: string | null;
  commentId: string | null;
  discussionId: string | null;
  decisionId: string | null;
};

export type ReminderTargetView = {
  target: ReminderTarget | null;
  preview: string | null;
  accessible: boolean;
  // Links for notifications and "Needs you", only while accessible.
  links: { conversationId: string | null; messageId: string | null; discussionId: string | null; commentId: string | null; decisionId: string | null };
};

const noLinks = { conversationId: null, messageId: null, discussionId: null, commentId: null, decisionId: null };

// The first line of a text, without Markdown markers, shortened.
export function firstLine(text: string | null | undefined, length = PREVIEW_LENGTH): string | null {
  const line = (text ?? "")
    .split("\n")
    .map((part) => part.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/, "").replace(/\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim())
    .find(Boolean);
  if (!line) return null;
  return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line;
}

export async function describeReminderTargets(userId: string, reminders: ReminderItemRef[]): Promise<Map<string, ReminderTargetView>> {
  const ids = (key: "messageId" | "commentId" | "discussionId" | "decisionId") =>
    [...new Set(reminders.map((reminder) => reminder[key]).filter((id): id is string => Boolean(id)))];
  const workspaceIds = [...new Set(reminders.map((reminder) => reminder.workspaceId))];
  const [memberships, messages, comments, discussions, decisions] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(undefined, userId), workspaceId: { in: workspaceIds } }, select: { workspaceId: true } }),
    ids("messageId").length
      ? prisma.message.findMany({
        where: { id: { in: ids("messageId") } },
        select: { id: true, workspaceId: true, body: true, deletedAt: true, conversationId: true, conversation: { select: { kind: true } } },
      })
      : [],
    ids("commentId").length
      ? prisma.comment.findMany({ where: { id: { in: ids("commentId") } }, select: { id: true, workspaceId: true, body: true, discussionId: true } })
      : [],
    ids("discussionId").length
      ? prisma.discussion.findMany({ where: { id: { in: ids("discussionId") } }, select: { id: true, workspaceId: true, title: true } })
      : [],
    ids("decisionId").length
      ? prisma.decision.findMany({ where: { id: { in: ids("decisionId") } }, select: { id: true, workspaceId: true, question: true, deletedAt: true } })
      : [],
  ]);
  const member = new Set(memberships.map((row) => row.workspaceId));
  const conversationIds = [...new Set(messages.map((message) => message.conversationId))];
  const participations = conversationIds.length
    ? await prisma.conversationMember.findMany({ where: { userId, conversationId: { in: conversationIds } }, select: { conversationId: true } })
    : [];
  const participant = new Set(participations.map((row) => row.conversationId));
  const messageById = new Map(messages.map((row) => [row.id, row]));
  const commentById = new Map(comments.map((row) => [row.id, row]));
  const discussionById = new Map(discussions.map((row) => [row.id, row]));
  const decisionById = new Map(decisions.map((row) => [row.id, row]));

  const views = new Map<string, ReminderTargetView>();
  for (const reminder of reminders) {
    const inWorkspace = (workspaceId: string) => workspaceId === reminder.workspaceId && member.has(workspaceId);
    let view: ReminderTargetView;
    if (reminder.messageId) {
      const message = messageById.get(reminder.messageId);
      // Public channels are readable by every member; anything else needs participation.
      const readable = Boolean(message && !message.deletedAt && inWorkspace(message.workspaceId)
        && (message.conversation.kind === "PUBLIC_CHANNEL" || participant.has(message.conversationId)));
      view = {
        target: { kind: "message", id: reminder.messageId, conversationId: readable && message ? message.conversationId : null },
        preview: readable ? firstLine(message?.body) : null,
        accessible: readable,
        links: readable && message ? { ...noLinks, conversationId: message.conversationId, messageId: message.id } : noLinks,
      };
    } else if (reminder.commentId) {
      const comment = commentById.get(reminder.commentId);
      const readable = Boolean(comment && inWorkspace(comment.workspaceId));
      view = {
        target: { kind: "comment", id: reminder.commentId, discussionId: readable && comment ? comment.discussionId : null },
        preview: readable ? firstLine(comment?.body) : null,
        accessible: readable,
        links: readable && comment ? { ...noLinks, discussionId: comment.discussionId, commentId: comment.id } : noLinks,
      };
    } else if (reminder.discussionId) {
      const discussion = discussionById.get(reminder.discussionId);
      const readable = Boolean(discussion && inWorkspace(discussion.workspaceId));
      view = {
        target: { kind: "discussion", id: reminder.discussionId },
        preview: readable ? firstLine(discussion?.title) : null,
        accessible: readable,
        links: readable ? { ...noLinks, discussionId: reminder.discussionId } : noLinks,
      };
    } else if (reminder.decisionId) {
      const decision = decisionById.get(reminder.decisionId);
      const readable = Boolean(decision && !decision.deletedAt && inWorkspace(decision.workspaceId));
      view = {
        target: { kind: "decision", id: reminder.decisionId },
        preview: readable ? firstLine(decision?.question) : null,
        accessible: readable,
        links: readable ? { ...noLinks, decisionId: reminder.decisionId } : noLinks,
      };
    } else {
      // Free-standing: only the note.
      view = { target: null, preview: null, accessible: member.has(reminder.workspaceId), links: noLinks };
    }
    views.set(reminder.id, view);
  }
  return views;
}

// "Reminder: <note or the item's first line>" (F12, step 3).
export function reminderTitle(note: string | null, view: ReminderTargetView | undefined): string {
  if (note) return note;
  if (view?.preview) return view.preview;
  return view?.target ? NO_ACCESS_COPY : "Reminder";
}
