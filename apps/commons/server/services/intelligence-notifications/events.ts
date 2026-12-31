// Intelligence notification events (H6 TDD, Features; FRD FR-41, FR-47). The
// decision services publish one after a check stands; the queue consumer
// plans the notification through the planner of its row. Planners filter
// recipients to current workspace members, never the actor; preferences are
// applied by planNotificationDeliveries afterwards.

// FR-41: the candidate decision's owner (or creator), once per pair of
// decisions; dedupe conflict:<decisionId>:<candidateId>.
export type DecisionConflictEvent = {
  kind: "decision_conflict";
  requestId: string;
  actorUserId: string;
  actorLabel: string;
  workspaceId: string;
  // The new decision (whose Checks panel the notification opens) and the decided one it may contradict.
  decisionId: string;
  candidateId: string;
  occurredAt: string;
};

export type IntelligenceNotificationEvent = DecisionConflictEvent;
