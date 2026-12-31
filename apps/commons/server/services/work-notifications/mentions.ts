import type { NotificationJobData } from "../../queue/notification.queue";
import type { TaskMentionsEvent } from "./events";

// TASK_MENTION for each member newly mentioned in a description or comment
// (work FRD, FR-12), never the author; dedupe task-mention:<taskId>:<source id>:<userId>.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then nobody hears.
export async function planTaskMentions(event: TaskMentionsEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
