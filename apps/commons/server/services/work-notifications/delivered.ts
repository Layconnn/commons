import type { NotificationJobData } from "../../queue/notification.queue";
import type { DecisionDeliveredEvent } from "./events";

// DECISION_DELIVERED to the decision's owner, or its creator when it has no
// owner (work FRD, FR-23; F6.3): "All work for "<question>" is done. Record
// the outcome when it's time.", linking to the outcome review; dedupe
// delivered:<decisionId>:<deliveredAt>. Asked for by the DECISION_DELIVERED
// work event's handler (server/work/handlers/delivered.ts) after commit.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then nobody hears.
export async function planDecisionDelivered(event: DecisionDeliveredEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
