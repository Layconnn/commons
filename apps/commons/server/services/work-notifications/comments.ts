import type { NotificationJobData } from "../../queue/notification.queue";
import type { TaskCommentEvent } from "./events";

// TASK_COMMENT to the assignee, the creator and earlier commenters, not the
// author, one per task until read (work FRD, FR-15); dedupe
// task-comment:<taskId>:<recipient>:<n>, as H4's page comments.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then nobody hears.
export async function planTaskComment(event: TaskCommentEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
