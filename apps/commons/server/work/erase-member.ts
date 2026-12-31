import { Prisma } from "../../app/generated/prisma/client";
import { emitLive } from "../live/publish";
import { workAfterMemberLeft } from "./work-membership";

type Tx = Prisma.TransactionClient;

// Work at account erasure (work FRD, FR-80; TDD, row 11). Their tasks,
// comments, projects and rules stay in their workspaces with "Former member"
// as creator or author; they stop being anyone's assignee or a project's
// lead; history reads "Former member" for what they did and for them as an
// assignee; and "@username" mentions of them in task descriptions and
// comments read "@Former member". GitHub links keep the GitHub login but no
// longer match them, because the match is made at read time through
// OAuthAccount, which the erasure deletes (server/github/authors.ts).

// "@username" as server/utils/mentions.ts finds it, for Postgres (ARE).
// Usernames are letters, digits and underscores, so they need no escaping.
export function mentionPattern(username: string): string | null {
  if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) return null;
  return `(^|[[:space:]([{,;:!?])@${username}(?![a-zA-Z0-9_@])`;
}

type Rewritten = { id: string; workspaceId: string; decisionId: string | null; projectId: string | null };

// Inside the erasure transaction, after the user row reads "Former member"
// and before the memberships go. `username` is the one they had.
export async function eraseWorkForMember(tx: Tx, params: { userId: string; username: string; workspaceIds: readonly string[]; label: string }): Promise<void> {
  const { userId, label } = params;
  const workspaceIds = [...params.workspaceIds];

  // Open tasks in their workspaces are unassigned with history and live
  // notices, and they stop leading projects, as when a member leaves (FR-79).
  for (const workspaceId of workspaceIds) await workAfterMemberLeft(tx, workspaceId, userId);
  // Closed tasks, and anything left in workspaces they had already left.
  const stillAssigned = await tx.task.findMany({ where: { assigneeId: userId }, select: { workspaceId: true }, distinct: ["workspaceId"] });
  await tx.task.updateMany({ where: { assigneeId: userId }, data: { assigneeId: null } });
  const stillLead = await tx.project.findMany({ where: { leadId: userId }, select: { id: true, workspaceId: true } });
  await tx.project.updateMany({ where: { leadId: userId }, data: { leadId: null } });

  // Names copied next to content.
  await tx.task.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  await tx.taskComment.updateMany({ where: { authorId: userId }, data: { authorLabel: label } });
  await tx.taskEvent.updateMany({ where: { actorId: userId }, data: { actorLabel: label } });
  await tx.project.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  await tx.automation.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  await tx.gitHubConnection.updateMany({ where: { connectedById: userId }, data: { connectedByLabel: label } });
  // History that names them as an assignee ({ id, label } snapshots).
  for (const side of ["fromValue", "toValue"] as const) {
    const column = Prisma.raw(`"${side}"`);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "TaskEvent" SET ${column} = jsonb_set(${column}::jsonb, '{label}', to_jsonb(${label}::text))
      WHERE "field" IN ('assignee', 'unassigned_left') AND ${column}->>'id' = ${userId}`);
  }

  // Mentions in descriptions and comments of their workspaces, where a
  // mention could name them (mentions resolve to members only).
  const pattern = mentionPattern(params.username);
  const tasks: Rewritten[] = [];
  const commented: { taskId: string; workspaceId: string }[] = [];
  if (pattern && workspaceIds.length) {
    const replacement = `\\1@${label}`;
    tasks.push(...await tx.$queryRaw<Rewritten[]>(Prisma.sql`
      UPDATE "Task" SET "description" = regexp_replace("description", ${pattern}, ${replacement}, 'gi'), "updatedAt" = now()
      WHERE "workspaceId" = ANY(${workspaceIds}::text[]) AND "description" ~* ${pattern}
      RETURNING "id", "workspaceId", "decisionId", "projectId"`));
    commented.push(...await tx.$queryRaw<{ taskId: string; workspaceId: string }[]>(Prisma.sql`
      UPDATE "TaskComment" SET "body" = regexp_replace("body", ${pattern}, ${replacement}, 'gi')
      WHERE "workspaceId" = ANY(${workspaceIds}::text[]) AND "deletedAt" IS NULL AND "body" ~* ${pattern}
      RETURNING "taskId", "workspaceId"`));
  }

  // Open lists, boards and task pages refetch (the caller publishes these
  // once the transaction has committed).
  for (const row of stillAssigned) emitLive({ k: "task.changed", w: row.workspaceId });
  for (const project of stillLead) emitLive({ k: "project.changed", w: project.workspaceId, j: project.id });
  for (const task of tasks) {
    emitLive({ k: "task.changed", w: task.workspaceId, i: task.id, ...(task.decisionId ? { x: task.decisionId } : {}), ...(task.projectId ? { j: task.projectId } : {}) });
  }
  for (const key of new Set(commented.map((row) => `${row.workspaceId}|${row.taskId}`))) {
    const [workspaceId, taskId] = key.split("|");
    emitLive({ k: "task.comments", w: workspaceId, i: taskId });
  }
}
