import type { NotificationJobData } from "../../queue/notification.queue";
import type { AutomationNotifyEvent } from "./events";

// AUTOMATION_NOTIFY from a rule's notify action, or to managers when a rule
// is turned off or the hourly limit is reached (work FRD, FR-65, FR-67);
// dedupe auto:<runId>:<userId>.
//
// Cross-row stub (row 1): row 9 replaces the body. Until then nobody hears.
export async function planAutomationNotify(event: AutomationNotifyEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
