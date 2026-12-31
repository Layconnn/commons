import type { NotificationJobData } from "../../queue/notification.queue";
import type { TaskDueEvent } from "./events";

// TASK_DUE on the due day after 08:00 in the assignee's zone (work FRD,
// FR-11), for a task still open and still theirs; dedupe task-due:<taskId>:<day>.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then nobody hears.
export async function planTaskDue(event: TaskDueEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
