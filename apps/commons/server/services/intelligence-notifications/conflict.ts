import type { NotificationJobData } from "../../queue/notification.queue";
import type { DecisionConflictEvent } from "./events";

// DECISION_CONFLICT to the candidate decision's owner, or its creator when it
// has no owner (FRD FR-41, FR-47): "A new proposal may contradict your
// decision "<question>"." linking to the new decision's Checks panel; dedupe
// conflict:<decisionId>:<candidateId>; never the actor, never a non-member.
// Row 1 stub: row 6 fills the body.
export async function planDecisionConflict(event: DecisionConflictEvent): Promise<NotificationJobData[]> {
  void event;
  return [];
}
