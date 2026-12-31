import type { NotificationJobData } from "../../queue/notification.queue";
import type { TaskAssignedEvent } from "./events";

// TASK_ASSIGNED to the new assignee when it is not the actor (work FRD,
// FR-10), linking to the task; dedupe task-assigned:<taskId>:<assigneeId>:<minute>,
// so reassigning back and forth within a minute notifies once.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then nobody hears.
export async function planTaskAssigned(event: TaskAssignedEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
