import type { LiveKind } from "@repo/validators/live";

import type { ActivityKind } from "../../app/generated/prisma/client";
import type { LiveNoticeInput } from "./publish";

// Every change written to the activity log also becomes a live notice (live
// updates TDD). Changes the log does not record emit their own.
const KIND: Record<ActivityKind, LiveKind> = {
  WORKSPACE_CREATED: "workspace.created",
  WORKSPACE_UPDATED: "workspace.updated",
  MEMBER_ADDED: "membership.added",
  MEMBER_ROLE_CHANGED: "membership.role",
  MEMBER_REMOVED: "membership.removed",
  OWNERSHIP_TRANSFERRED: "membership.owner",
  DISCUSSION_CREATED: "discussion.created",
  DISCUSSION_UPDATED: "discussion.updated",
  DISCUSSION_DELETED: "discussion.deleted",
  COMMENT_CREATED: "comment.created",
  COMMENT_UPDATED: "comment.updated",
  COMMENT_DELETED: "comment.deleted",
  COMMENT_PINNED: "comment.pinned",
  COMMENT_UNPINNED: "comment.pinned",
  DECISION_PROPOSED: "decision.proposed",
  DECISION_EDITED: "decision.edited",
  DECISION_FINALIZED: "decision.finalized",
  DECISION_SUPERSEDED: "decision.replaced",
  DECISION_DELETED: "decision.deleted",
  DECISION_REVIEW_REQUESTED: "decision.review",
  DECISION_REVIEW_RESPONDED: "decision.review",
  DECISION_REVIEW_WITHDRAWN: "decision.review",
  DECISION_REVIEWS_RESET: "decision.review",
  DECISION_REVIEW_RULE_CHANGED: "decision.review",
  // Signature depth (H2 TDD, Live updates): changes around a decision refresh
  // it; links refresh both ends (the rule matches the workspace); questions
  // refresh their discussion.
  DECISION_PROMOTED_FROM_COMMENT: "decision.proposed",
  DECISION_DETAILS_CHANGED: "decision.edited",
  DECISION_DISSENT_RECORDED: "decision.edited",
  DECISION_DISSENT_EDITED: "decision.edited",
  DECISION_DISSENT_WITHDRAWN: "decision.edited",
  DECISION_REVISITED: "decision.edited",
  DECISION_OUTCOME_REVIEWED: "decision.edited",
  DECISION_LINKED: "decision.linked",
  DECISION_UNLINKED: "decision.linked",
  QUESTION_ASKED: "question.changed",
  QUESTION_ANSWERED: "question.changed",
  QUESTION_REOPENED: "question.changed",
  // Real time (H3 TDD, Live updates). Only public channels and non-private
  // polls write events; a promotion carries the decision only, so a private
  // source is never revealed (the service sends the message's badge privately).
  CHANNEL_CREATED: "conversation.changed",
  CHANNEL_UPDATED: "conversation.changed",
  CHANNEL_ARCHIVED: "conversation.changed",
  CHANNEL_UNARCHIVED: "conversation.changed",
  POLL_CREATED: "poll.changed",
  POLL_CLOSED: "poll.changed",
  POLL_CONVERTED: "poll.changed",
  DECISION_PROMOTED_FROM_MESSAGE: "decision.proposed",
  // Knowledge (H4 TDD, Live updates). Events exist only for non-private
  // pages, so these reach the workspace; a proposal from a page carries the
  // decision only (the service sends page.content for the page itself).
  PAGE_CREATED: "page.changed",
  PAGE_ARCHIVED: "page.changed",
  PAGE_RESTORED: "page.changed",
  PAGE_VERIFIED: "page.changed",
  PAGE_VERSION_NAMED: "page.versions",
  DATABASE_CREATED: "page.changed",
  DECISION_PROPOSED_FROM_PAGE: "decision.proposed",
  // Work (H5 TDD, Live updates). DECISION_DELIVERED refreshes every view of
  // the decision, its chips and its Delivery section.
  TASK_CREATED: "task.changed",
  TASK_COMPLETED: "task.changed",
  TASK_DELETED: "task.changed",
  PROJECT_CREATED: "project.changed",
  PROJECT_UPDATED: "project.changed",
  CYCLE_STARTED: "cycle.changed",
  CYCLE_COMPLETED: "cycle.changed",
  DECISION_DELIVERED: "decision.edited",
  GITHUB_CONNECTED: "github.changed",
  GITHUB_DISCONNECTED: "github.changed",
  AUTOMATION_CREATED: "automation.changed",
  AUTOMATION_DISABLED: "automation.changed",
  // Intelligence (H6 TDD, Live updates): the workspace switch and its terms.
  AI_ENABLED: "intelligence.changed",
  AI_DISABLED: "intelligence.changed",
  // Enterprise (H7 TDD, Live updates). An import also changes the page tree
  // (noticesFromActivity adds page.changed).
  TEAM_CREATED: "team.changed",
  TEAM_UPDATED: "team.changed",
  TEAM_ARCHIVED: "team.changed",
  TEAM_RESTORED: "team.changed",
  TEAM_MEMBERS_CHANGED: "team.changed",
  IMPORT_COMPLETED: "import.changed",
  IMPORT_UNDONE: "import.changed",
  // Public Premises.
  DECISION_REOPENED: "decision.reopened",
  DECISION_KEPT: "decision.kept",
};

export type ActivityNoticeSource = {
  workspaceId: string;
  // Null for a rule, GitHub or Commons: no `by`, so every tab announces it (H5 FR-70).
  actorUserId: string | null;
  kind: ActivityKind;
  subjectType: string;
  subjectId: string;
  summary?: Record<string, unknown>;
};

// Every notice one event sends: its own, and the ones H7 adds beside it.
export function noticesFromActivity(input: ActivityNoticeSource): LiveNoticeInput[] {
  const notice = noticeFromActivity(input);
  const by = input.actorUserId ? { by: input.actorUserId } : {};
  // Imported pages and databases appear in the tree, and leave it on undo.
  if (input.kind === "IMPORT_COMPLETED" || input.kind === "IMPORT_UNDONE") {
    return [notice, { k: "page.changed", w: input.workspaceId, ...by }];
  }
  // A guest joining or leaving moves the Guests page (FR-26).
  const role = input.kind === "MEMBER_ADDED" ? input.summary?.role : input.kind === "MEMBER_REMOVED" ? input.summary?.previousRole : undefined;
  if (role === "GUEST") return [notice, { k: "guest.changed", w: input.workspaceId, ...by }];
  return [notice];
}

export function noticeFromActivity(input: ActivityNoticeSource): LiveNoticeInput {
  const notice: LiveNoticeInput = { k: KIND[input.kind], w: input.workspaceId, ...(input.actorUserId ? { by: input.actorUserId } : {}) };
  const discussionId = typeof input.summary?.discussionId === "string" ? input.summary.discussionId : undefined;
  const decisionId = typeof input.summary?.decisionId === "string" ? input.summary.decisionId : undefined;
  switch (input.subjectType) {
    case "MEMBER": return { ...notice, u: input.subjectId };
    case "WORKSPACE": return input.kind === "WORKSPACE_CREATED" && input.actorUserId ? { ...notice, u: input.actorUserId } : notice;
    case "DISCUSSION": return { ...notice, d: input.subjectId };
    case "COMMENT": return { ...notice, c: input.subjectId, ...(discussionId ? { d: discussionId } : {}) };
    // A promotion names its discussion, so the promoted reply's badge refreshes.
    case "DECISION": return { ...notice, x: input.subjectId, ...(input.kind === "DECISION_PROMOTED_FROM_COMMENT" && discussionId ? { d: discussionId } : {}) };
    // A question's subject is its comment.
    case "QUESTION": return { ...notice, c: input.subjectId, ...(discussionId ? { d: discussionId } : {}) };
    // A public channel's id is its conversation id.
    case "CHANNEL": return { ...notice, t: input.subjectId };
    // A discussion poll also refreshes its thread.
    case "POLL": return { ...notice, p: input.subjectId, ...(discussionId ? { d: discussionId } : {}) };
    // A page (databases and rows are pages too).
    case "PAGE": return { ...notice, g: input.subjectId };
    // A task names its decision, so the decision's Delivery and chips refresh.
    case "TASK": return { ...notice, i: input.subjectId, ...(decisionId ? { x: decisionId } : {}) };
    case "PROJECT": return { ...notice, j: input.subjectId };
    case "TEAM":
    case "IMPORT": return { ...notice, x: input.subjectId };
    default: return notice;
  }
}
