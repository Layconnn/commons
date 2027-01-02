// Work notification events (work TDD, Background work; FRD FR-10 to FR-12,
// FR-15, FR-23, FR-65, FR-77). A service, the sweep or a work-event handler
// publishes one; the queue consumer plans one notification per recipient
// through the planner of its row. Planners filter recipients to current
// workspace members and apply nothing else (preferences are applied by
// planNotificationDeliveries afterwards). actorUserId is null for changes by
// a rule, GitHub or Commons; actorLabel is what the notification names.

type Base = {
  requestId: string;
  actorUserId: string | null;
  actorLabel: string;
  workspaceId: string;
  occurredAt: string;
};

// FR-10: dedupe task-assigned:<taskId>:<assigneeId>:<minute>, the minute of
// assignedAt (the work event's time, so a retried event dedupes) or occurredAt.
export type TaskAssignedEvent = Base & { kind: "task_assigned"; taskId: string; assigneeId: string; assignedAt?: string };

// FR-11: from the sweep, dedupe task-due:<taskId>:<day>.
export type TaskDueEvent = Base & { kind: "task_due"; taskId: string; assigneeId: string; day: string };

// FR-12: new mentions in a description or a comment, dedupe
// task-mention:<taskId>:<source id>:<userId>.
export type TaskMentionsEvent = Base & {
  kind: "task_mentions";
  taskId: string;
  source: { kind: "description" | "comment"; id: string };
  userIds: string[];
  // People mentioned through a team, and its handle (H7 FR-10).
  viaTeams?: Record<string, string>;
};

// FR-15: the assignee, the creator and earlier commenters, dedupe
// task-comment:<taskId>:<recipient>:<n>.
export type TaskCommentEvent = Base & { kind: "task_comment"; taskId: string; commentId: string };

// FR-23: the owner (or the creator), dedupe delivered:<decisionId>:<deliveredAt>.
export type DecisionDeliveredEvent = Base & { kind: "decision_delivered"; decisionId: string; deliveredAt: string };

// FR-65, FR-67: a rule's notify action, or managers told about a rule turned
// off or the hourly limit; dedupe auto:<runId>:<userId>.
export type AutomationNotifyEvent = Base & {
  kind: "automation_notify";
  runId: string;
  automationId: string;
  recipientUserIds: string[];
  message: string;
  taskId: string | null;
  decisionId: string | null;
};

export type WorkNotificationEvent =
  | TaskAssignedEvent
  | TaskDueEvent
  | TaskMentionsEvent
  | TaskCommentEvent
  | DecisionDeliveredEvent
  | AutomationNotifyEvent;
