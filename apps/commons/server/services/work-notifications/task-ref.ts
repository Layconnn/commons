import { formatKey } from "../../../lib/work/keys";
import { prisma } from "../../db/prisma";

// A task as its notifications name it: "COM-42 Add search index" (work FRD,
// FR-77). null when the task is gone or belongs to another workspace.
export async function notifiedTask(taskId: string, workspaceId: string) {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId },
    select: { id: true, number: true, title: true, assigneeId: true, createdById: true, workspace: { select: { taskPrefix: true } } },
  });
  if (!task) return null;
  const key = formatKey(task.workspace.taskPrefix ?? "TASK", task.number);
  const title = task.title.length > 80 ? `${task.title.slice(0, 79)}…` : task.title;
  return { id: task.id, key, name: `${key} ${title}`, assigneeId: task.assigneeId, createdById: task.createdById };
}
