import type { NotificationJobData } from "../../queue/notification.queue";
import type { PageVerificationDueEvent } from "./events";

// PAGE_VERIFICATION_DUE for the owner on the expiry day in their time zone
// (knowledge FRD, FR-60); dedupe verify:<pageId>:<day>.
//
// Cross-row stub (row 1): row 10 replaces the body. Until then nobody hears.
export async function planVerificationDue(event: PageVerificationDueEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
