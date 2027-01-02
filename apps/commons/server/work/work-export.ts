import { formatKey } from "../../lib/work/keys";
import { prisma } from "../db/prisma";
import { fullMemberWhere } from "../enterprise/membership";

// Work in an account export (work FRD, FR-80; TDD, row 11): the tasks the
// person created or is assigned (key, title, description, status, dates,
// decision number), their task comments, the projects they lead or created
// and the automation rules they created.
//
// What it names follows what they may still see (NFR-2): a task someone else
// wrote is included only while they belong to its workspace, and a decision
// number only while the decision exists. Where a task came from (the quote
// from a message or page) is left out, since the source may be private.

const TASK_SELECT = {
  id: true, workspaceId: true, number: true, title: true, description: true, status: true, priority: true, estimate: true,
  assigneeId: true, createdById: true, dueOn: true, startedAt: true, completedAt: true, canceledAt: true, createdAt: true, updatedAt: true,
  workspace: { select: { taskPrefix: true } },
  decision: { select: { number: true, deletedAt: true } },
  project: { select: { name: true } },
} as const;

const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const keyOf = (task: { number: number; workspace: { taskPrefix: string | null } }) => formatKey(task.workspace.taskPrefix ?? "TASK", task.number);

export async function exportWork(userId: string) {
  const memberOf = (await prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspaceId: true } })).map((row) => row.workspaceId);
  const [tasks, comments, projects, rules] = await Promise.all([
    prisma.task.findMany({
      where: { OR: [{ createdById: userId }, { assigneeId: userId, workspaceId: { in: memberOf } }] },
      select: TASK_SELECT,
      orderBy: [{ workspaceId: "asc" }, { number: "asc" }],
    }),
    prisma.taskComment.findMany({
      where: { authorId: userId },
      select: { id: true, workspaceId: true, taskId: true, body: true, editedAt: true, deletedAt: true, createdAt: true, task: { select: { number: true, workspace: { select: { taskPrefix: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.project.findMany({
      where: { OR: [{ createdById: userId }, { leadId: userId }] },
      select: { id: true, workspaceId: true, name: true, icon: true, description: true, status: true, leadId: true, createdById: true, targetDate: true, startedAt: true, completedAt: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.automation.findMany({
      where: { createdById: userId },
      select: { id: true, workspaceId: true, name: true, enabled: true, trigger: true, conditions: true, actions: true, lastRunAt: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return {
    tasks: tasks.map((task) => ({
      taskId: task.id,
      workspaceId: task.workspaceId,
      key: keyOf(task),
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      estimate: task.estimate,
      created: task.createdById === userId,
      assigned: task.assigneeId === userId,
      decisionNumber: task.decision && !task.decision.deletedAt ? task.decision.number : null,
      project: task.project?.name ?? null,
      dueOn: day(task.dueOn),
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      canceledAt: task.canceledAt,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    })),
    taskComments: comments.map(({ task, ...row }) => ({ ...row, task: keyOf(task) })),
    projects: projects.map(({ leadId, createdById, ...row }) => ({ ...row, created: createdById === userId, lead: leadId === userId })),
    automations: rules,
  };
}
