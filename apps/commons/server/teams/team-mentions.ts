import type { Prisma } from "../../app/generated/prisma/client";
import { TEAM_MENTION_MAX_MEMBERS } from "../../lib/enterprise/limits";
import { extractTeamHandles } from "../../lib/enterprise/team-handles";
import { fullMemberWhere } from "../enterprise/membership";

// Team mentions (H7 TDD, Teams; FRD FR-10). The four mention planners
// (messages, discussion comments, pages, tasks) call this through their H7
// slot lines: active teams' @handles in the text (a full member's own
// username wins), teams up to 100 members, filtered by canRead, minus the
// writer and anyone already mentioned. One entry per person, under the first
// team that names them.

type Db = Prisma.TransactionClient;

export type TeamMentionRecipient = { userId: string; teamHandle: string };

// Of these handles, the ones that name an active team of the workspace.
export async function activeTeamHandles(db: Db, workspaceId: string, handles: readonly string[]): Promise<string[]> {
  if (!handles.length) return [];
  const teams = await db.team.findMany({ where: { workspaceId, archivedAt: null, handle: { in: [...handles] } }, select: { handle: true } });
  const active = new Set(teams.map((team) => team.handle));
  return handles.filter((handle) => active.has(handle));
}

export async function teamMentionRecipients(
  db: Db,
  input: { workspaceId: string; text: string; writerId: string; alreadyMentioned?: readonly string[]; canRead: (userIds: string[]) => Promise<string[]> },
): Promise<TeamMentionRecipient[]> {
  const handles = extractTeamHandles(input.text);
  if (!handles.length) return [];
  const teams = await db.team.findMany({
    where: { workspaceId: input.workspaceId, archivedAt: null, handle: { in: handles } },
    select: { id: true, handle: true, _count: { select: { members: true } } },
  });
  if (!teams.length) return [];
  // A guest cannot mention a team (H7 FR-24).
  if (!await db.workspaceMember.findFirst({ where: { ...fullMemberWhere(input.workspaceId), userId: input.writerId }, select: { id: true } })) return [];
  const people = await db.workspaceMember.findMany({
    where: { ...fullMemberWhere(input.workspaceId), user: { username: { in: teams.map((team) => team.handle), mode: "insensitive" } } },
    select: { user: { select: { username: true } } },
  });
  const usernames = new Set(people.map((person) => person.user.username.toLowerCase()));
  const mentioned = teams
    .filter((team) => !usernames.has(team.handle) && team._count.members <= TEAM_MENTION_MAX_MEMBERS)
    .sort((a, b) => handles.indexOf(a.handle) - handles.indexOf(b.handle));
  if (!mentioned.length) return [];

  const members = await db.teamMember.findMany({
    where: { teamId: { in: mentioned.map((team) => team.id) }, membership: { role: { not: "GUEST" } } },
    select: { teamId: true, userId: true },
  });
  const skip = new Set([input.writerId, ...(input.alreadyMentioned ?? [])]);
  const recipients = new Map<string, string>();
  for (const team of mentioned) {
    for (const member of members) {
      if (member.teamId === team.id && !skip.has(member.userId) && !recipients.has(member.userId)) recipients.set(member.userId, team.handle);
    }
  }
  if (!recipients.size) return [];
  const readers = new Set(await input.canRead([...recipients.keys()]));
  return [...recipients].filter(([userId]) => readers.has(userId)).map(([userId, teamHandle]) => ({ userId, teamHandle }));
}
