import { prisma, prismaTx } from "../db/prisma";
import { extractMentions } from "../utils/mentions";
import { notificationService } from "./notification.service";
import { fullMemberIds, fullMemberWhere } from "../enterprise/membership";
import { teamMentionRecipients } from "../teams/team-mentions";

// Mentions in task descriptions and comments (work FRD, FR-12): @username of
// a current member of the workspace, never the writer. Edits notify only the
// members they newly mention.

// Who a text mentions: by name (null), or as a member of @<team handle> (H7 FR-10).
export type MentionedMembers = Map<string, string | null>;

// Members of the workspace mentioned in text, other than the writer.
export async function mentionedMembers(workspaceId: string, writerId: string | null, text: string): Promise<MentionedMembers> {
  const usernames = extractMentions(text);
  const members = !usernames.length ? [] : await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), user: { username: { in: usernames, mode: "insensitive" } } },
    select: { userId: true },
  });
  const mentioned = [...new Set(members.map((member) => member.userId))].filter((userId) => userId !== writerId);
  // Every full member reads a task.
  const teams = await teamMentionRecipients(prismaTx, {
    workspaceId, text, writerId: writerId ?? "", alreadyMentioned: mentioned,
    canRead: (userIds) => fullMemberIds(prismaTx, workspaceId, userIds),
  });
  return new Map<string, string | null>([...teams.map((team) => [team.userId, team.teamHandle] as const), ...mentioned.map((userId) => [userId, null] as const)]);
}

export async function mentionedMemberIds(workspaceId: string, writerId: string | null, text: string): Promise<string[]> {
  return [...(await mentionedMembers(workspaceId, writerId, text)).keys()];
}

// The members a change newly mentions, and which of them through a team.
export async function newlyMentioned(workspaceId: string, writerId: string | null, before: string, after: string): Promise<{ userIds: string[]; viaTeams: Record<string, string> }> {
  const [old, next] = await Promise.all([
    before ? mentionedMembers(workspaceId, writerId, before) : Promise.resolve<MentionedMembers>(new Map()),
    mentionedMembers(workspaceId, writerId, after),
  ]);
  const added = [...next].filter(([userId]) => !old.has(userId));
  return { userIds: added.map(([userId]) => userId), viaTeams: Object.fromEntries(added.flatMap(([userId, handle]) => (handle ? [[userId, handle]] : []))) };
}

// TASK_MENTION for members a description newly mentions (before is "" for a
// new task). Task services call it after their change commits.
export async function notifyDescriptionMentions(params: {
  requestId?: string;
  workspaceId: string;
  taskId: string;
  actor: { userId: string; label: string };
  before: string;
  after: string;
}): Promise<void> {
  if (params.before === params.after) return;
  const added = await newlyMentioned(params.workspaceId, params.actor.userId, params.before, params.after);
  if (!added.userIds.length) return;
  await notificationService.enqueueWorkEvent({
    kind: "task_mentions", requestId: params.requestId, actorUserId: params.actor.userId, actorLabel: params.actor.label,
    workspaceId: params.workspaceId, taskId: params.taskId, source: { kind: "description", id: params.taskId }, ...added,
  });
}
