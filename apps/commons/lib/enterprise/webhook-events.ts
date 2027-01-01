import type { WebhookCatalogEntry, WebhookEventType } from "@repo/validators/enterprise";

// The webhook event catalog (H7 FRD, FR-42): each type's description for the
// endpoint form and the developers page, and the activity kinds that
// produce it (server/webhooks/outbox.ts, row 7). Payloads carry names, titles
// and ids, never full content. POLL_CONVERTED is left out: the same change
// also records the proposal it made, and one proposal is one event.

type CatalogRow = WebhookCatalogEntry & { kinds: readonly string[] };

const ROWS: readonly CatalogRow[] = [
  { type: "decision.proposed", area: "decisions", description: "A decision was proposed.", kinds: ["DECISION_PROPOSED", "DECISION_PROMOTED_FROM_COMMENT", "DECISION_PROMOTED_FROM_MESSAGE", "DECISION_PROPOSED_FROM_PAGE"] },
  { type: "decision.edited", area: "decisions", description: "A proposal or a decision's details changed.", kinds: ["DECISION_EDITED", "DECISION_DETAILS_CHANGED"] },
  { type: "decision.finalized", area: "decisions", description: "A decision was finalized.", kinds: ["DECISION_FINALIZED"] },
  { type: "decision.superseded", area: "decisions", description: "A decision was replaced by a newer one.", kinds: ["DECISION_SUPERSEDED"] },
  { type: "decision.deleted", area: "decisions", description: "A proposal was deleted.", kinds: ["DECISION_DELETED"] },
  { type: "decision.dissent_recorded", area: "decisions", description: "Someone recorded dissent on a decision.", kinds: ["DECISION_DISSENT_RECORDED"] },
  { type: "decision.linked", area: "decisions", description: "Two decisions were linked.", kinds: ["DECISION_LINKED"] },
  { type: "decision.review_requested", area: "decisions", description: "Someone was asked to review a proposal.", kinds: ["DECISION_REVIEW_REQUESTED"] },
  { type: "decision.reviewed", area: "decisions", description: "A reviewer answered.", kinds: ["DECISION_REVIEW_RESPONDED"] },
  { type: "decision.revisited", area: "decisions", description: "A decision was revisited.", kinds: ["DECISION_REVISITED"] },
  { type: "decision.outcome_reviewed", area: "decisions", description: "A decision's outcome was reviewed.", kinds: ["DECISION_OUTCOME_REVIEWED"] },
  { type: "decision.delivered", area: "decisions", description: "The work on a decision is finished.", kinds: ["DECISION_DELIVERED"] },
  { type: "discussion.created", area: "conversations", description: "A discussion was started.", kinds: ["DISCUSSION_CREATED"] },
  { type: "discussion.deleted", area: "conversations", description: "A discussion was deleted.", kinds: ["DISCUSSION_DELETED"] },
  { type: "comment.created", area: "conversations", description: "Someone replied in a discussion.", kinds: ["COMMENT_CREATED"] },
  { type: "question.answered", area: "conversations", description: "A question was answered.", kinds: ["QUESTION_ANSWERED"] },
  { type: "channel.created", area: "conversations", description: "A public channel was created.", kinds: ["CHANNEL_CREATED"] },
  { type: "channel.archived", area: "conversations", description: "A public channel was archived.", kinds: ["CHANNEL_ARCHIVED"] },
  { type: "poll.closed", area: "conversations", description: "A poll closed.", kinds: ["POLL_CLOSED"] },
  { type: "page.created", area: "knowledge", description: "A shared page or database was created.", kinds: ["PAGE_CREATED", "DATABASE_CREATED"] },
  { type: "page.verified", area: "knowledge", description: "A page was verified.", kinds: ["PAGE_VERIFIED"] },
  { type: "task.created", area: "work", description: "A task was created.", kinds: ["TASK_CREATED"] },
  { type: "task.completed", area: "work", description: "A task was completed.", kinds: ["TASK_COMPLETED"] },
  { type: "project.created", area: "work", description: "A project was created.", kinds: ["PROJECT_CREATED"] },
  { type: "cycle.completed", area: "work", description: "A cycle was completed.", kinds: ["CYCLE_COMPLETED"] },
  { type: "member.added", area: "members", description: "Someone joined the workspace.", kinds: ["MEMBER_ADDED"] },
  { type: "member.removed", area: "members", description: "Someone left or was removed.", kinds: ["MEMBER_REMOVED"] },
  { type: "member.role_changed", area: "members", description: "A member's role changed.", kinds: ["MEMBER_ROLE_CHANGED"] },
  { type: "team.created", area: "members", description: "A team was created.", kinds: ["TEAM_CREATED"] },
  { type: "team.members_changed", area: "members", description: "People joined or left a team.", kinds: ["TEAM_MEMBERS_CHANGED"] },
  { type: "import.completed", area: "integrations", description: "An import finished.", kinds: ["IMPORT_COMPLETED"] },
];

export const WEBHOOK_CATALOG: WebhookCatalogEntry[] = ROWS.map(({ type, area, description }) => ({ type, area, description }));

const TYPE_BY_KIND: ReadonlyMap<string, WebhookEventType> = new Map(ROWS.flatMap(({ type, kinds }) => kinds.map((kind) => [kind, type] as const)));

// The event type an activity kind produces, or null when it produces none.
export function webhookEventFor(kind: string): WebhookEventType | null {
  return TYPE_BY_KIND.get(kind) ?? null;
}
