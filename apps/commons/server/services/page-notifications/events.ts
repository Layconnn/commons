// Page notification events (knowledge TDD, Background work; FRD FR-17, FR-38,
// FR-60, FR-69, FR-71). A request or the derive step publishes one; the queue
// consumer plans one notification per recipient through the planner of its
// row. Recipients are filtered through requirePage(read) there, so nobody
// hears about a page they cannot read.

export type PageMentionsEvent = {
  kind: "page_mentions";
  requestId: string;
  // The page's last editor (the derive step plans mentions after edits).
  actorUserId: string;
  workspaceId: string;
  pageId: string;
  // New mentions since the last derive, one per block and member (FR-17).
  mentions: { blockId: string; userId: string }[];
  // New team mentions, one per block and handle (H7 FR-10): row 2's derive
  // step sends them and planPageMentions expands them to people.
  teamMentions?: { blockId: string; handle: string }[];
  occurredAt: string;
};

export type PageCommentEvent = {
  kind: "page_comment";
  requestId: string;
  actorUserId: string;
  workspaceId: string;
  pageId: string;
  threadId: string;
  commentId: string;
  occurredAt: string;
};

export type PageTasksAssignedEvent = {
  kind: "page_tasks_assigned";
  requestId: string;
  actorUserId: string;
  workspaceId: string;
  pageId: string;
  // Tasks whose owner changed to someone not yet told (FR-69).
  tasks: { taskId: string; assigneeId: string }[];
  occurredAt: string;
};

export type PageVerificationDueEvent = {
  kind: "page_verification_due";
  requestId: string;
  // The owner: the notification is about their own page.
  actorUserId: string;
  workspaceId: string;
  pageId: string;
  ownerId: string;
  // The expiry day in the owner's zone, "2027-04-03" (dedupe verify:<pageId>:<day>).
  day: string;
  occurredAt: string;
};

export type PageNotificationEvent = PageMentionsEvent | PageCommentEvent | PageTasksAssignedEvent | PageVerificationDueEvent;
