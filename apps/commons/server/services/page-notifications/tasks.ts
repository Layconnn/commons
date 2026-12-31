import type { NotificationJobData } from "../../queue/notification.queue";
import type { PageTasksAssignedEvent } from "./events";

// PAGE_TASK_ASSIGNED when an action item is first assigned to a member who can
// read the page (knowledge FRD, FR-69); dedupe page-task:<taskId>:<assigneeId>.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then nobody hears.
export async function planPageTasks(event: PageTasksAssignedEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
