import { prisma, prismaTx } from "../db/prisma";
import { extractMentions } from "../utils/mentions";
import { notificationService } from "./notification.service";
import { fullMemberIds, fullMemberWhere } from "../enterprise/membership";
import { teamMentionRecipients } from "../teams/team-mentions";

// Mentions in task descriptions and comments (work FRD, FR-12): @username of
// a current member of the workspace, never the writer. Edits notify only the
// members they newly mention.

// Members of the workspace mentioned in text, other than the writer.
export async function mentionedMemberIds(workspaceId: string, writerId: string | null, text: string): Promise<string[]> {
  const usernames = extractMentions(text);
  if (!usernames.length) return [];
  const members = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), user: { username: { in: usernames, mode: "insensitive" } } },
    select: { userId: true },
  });
  const mentioned = [...new Set(members.map((member) => member.userId))].filter((userId) => userId !== writerId);
  // H7 slot (team mentions, FR-10): row 2 fills teamMentionRecipients's body. Every full member reads a task.
  const teams = await teamMentionRecipients(prismaTx, {
    workspaceId, text, writerId: writerId ?? "", alreadyMentioned: mentioned,
    canRead: (userIds) => fullMemberIds(prismaTx, workspaceId, userIds),
  });
  return [...new Set([...mentioned, ...teams.map((team) => team.userId)])];
}

// TASK_MENTION for members a description newly mentions (before is "" for a
// new task). Task services call it after their change commits.
export async function notifyDescriptionMentions(params: {
  requestId: string;
  workspaceId: string;
  taskId: string;
  actor: { userId: string; label: string };
  before: string;
  after: string;
}): Promise<void> {
  if (params.before === params.after) return;
  const [before, after] = await Promise.all([
    params.before ? mentionedMemberIds(params.workspaceId, params.actor.userId, params.before) : Promise.resolve([]),
    mentionedMemberIds(params.workspaceId, params.actor.userId, params.after),
  ]);
  const added = after.filter((userId) => !before.includes(userId));
  if (!added.length) return;
  await notificationService.enqueueWorkEvent({
    kind: "task_mentions", requestId: params.requestId, actorUserId: params.actor.userId, actorLabel: params.actor.label,
    workspaceId: params.workspaceId, taskId: params.taskId, source: { kind: "description", id: params.taskId }, userIds: added,
  });
}
