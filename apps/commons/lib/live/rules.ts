import type { LiveKind, LiveNotice } from "@repo/validators/live";

// From a change notice to the cached queries it affects (live updates TDD,
// "Rules"; FR-2). A target names a tRPC procedure and, optionally, the input
// fields that must match the notice, so only the data the change alters is
// refreshed. Only queries that are on screen refetch; the rest are marked
// stale and refetch when next shown.
export type LiveTarget = {
  path: string;
  // Query input field -> notice field it must equal.
  match?: Partial<Record<string, "w" | "d" | "c" | "x" | "u" | "t" | "p" | "g" | "i" | "j">>;
};

// Everything: for rare changes that show in many places (a teammate's name).
export const EVERYTHING = "*";

const ws = { workspaceId: "w" } as const;
// Enterprise (H7 FR-23): what a guest's home and navigation list, which
// follows their channels' unread counts, page titles and decision statuses.
const sharedWithGuest: LiveTarget = { path: "guest.sharedWithMe", match: ws };
const disc = { discussionId: "d" } as const;
const dec = { decisionId: "x" } as const;
// Real time (H3): a conversation, a poll, and a message (named by c).
const conv = { conversationId: "t" } as const;
const poll = { pollId: "p" } as const;
const msg = { messageId: "c" } as const;
// Knowledge (H4): a page (g), and a database (g on database.changed).
const pg = { pageId: "g" } as const;
const db = { databaseId: "g" } as const;
// Work (H5): a task (i) and a project (j).
const tk = { taskId: "i" } as const;
const pj = { projectId: "j" } as const;

// Intelligence (H6 TDD, Live updates): Catch me up follows every change it
// lists. cachedBrief only recomputes "n new things since this brief" (a
// count, no model call); no notice ever regenerates AI output (FR-22).
// Home's cards count changes in up to 12 workspaces, so they are not here:
// CatchUpCards refetches them from a throttled listener (catchUpCounts).
const catchUp: LiveTarget[] = [
  { path: "catchUp.changes", match: ws },
  { path: "catchUp.cachedBrief", match: ws },
];

// Enterprise (H7 TDD, Live updates): a team (x).
const tm = { teamId: "x" } as const;
const teamOwned: LiveTarget = { path: "team.owned" };
// What a member's capabilities decide, for the navigation and both
// permissions pages.
const permissions: LiveTarget[] = [
  { path: "permissions.mine", match: ws },
  { path: "permissions.matrix", match: ws },
  { path: "permissions.explain", match: ws },
];

// The audit log counts new entries; its open list keeps its order until the
// reader asks (H7 FR-31). Every activity notice carries this target.
const auditCount: LiveTarget = { path: "audit.newCount", match: ws };

const pulse: LiveTarget[] = [
  { path: "home.pulse" },
  { path: "activity.listByWorkspace", match: ws },
  auditCount,
  ...catchUp,
];

const discussionThread: LiveTarget[] = [
  { path: "comment.listByDiscussion", match: disc },
  { path: "discussion.getById", match: disc },
  { path: "discussion.context", match: disc },
  { path: "discussion.listByWorkspace", match: ws },
  { path: "home.needsYou" },
  { path: "search.query" },
  ...pulse,
];

const decision: LiveTarget[] = [
  { path: "decision.getById", match: dec },
  { path: "decisionReview.list", match: dec },
  { path: "decision.revisions", match: dec },
  { path: "decision.replacementHistory", match: dec },
  { path: "decision.replacementCandidates", match: ws },
  { path: "decision.listByWorkspace", match: ws },
  { path: "discussion.context" },
  { path: "discussion.listByWorkspace", match: ws },
  { path: "home.needsYou" },
  { path: "home.recentDecisions" },
  { path: "home.reasons" },
  { path: "search.query" },
  { path: "saved.list" },
  // Signature depth (H2 TDD, Live updates): the reads around a decision.
  { path: "dissent.list", match: dec },
  { path: "dissent.history", match: dec },
  { path: "followThrough.history", match: dec },
  { path: "decisionLink.list", match: dec },
  { path: "decisionInsights.timeline", match: ws },
  { path: "decisionInsights.health", match: ws },
  { path: "decisionInsights.graph", match: ws },
  { path: "decisionInsights.healthForHome" },
  // Knowledge (H4 TDD, Live updates): embeds, decision cells, "Decisions from
  // this page", a decision's Pages and its follow-ups follow every change.
  { path: "pageLink.embeds" },
  { path: "pageLink.decisionsFrom" },
  { path: "pageLink.forDecision", match: dec },
  { path: "pageTask.forDecision", match: dec },
  { path: "database.rows" },
  // The meeting panel shows each decision's status (H4 row 11, FR-68).
  { path: "meeting.items" },
  { path: "database.row" },
  // Work (H5 TDD, Live updates): Delivery, chips, Why panels and a task's
  // decision follow every decision change.
  { path: "delivery.forDecision", match: dec },
  { path: "delivery.chips" },
  { path: "why.forTask" },
  { path: "why.lookup" },
  { path: "task.get" },
  // The task form's decision picker (row 2, FR-17).
  { path: "task.decisionOptions", match: ws },
  // Intelligence (H6): the Checks panel and Similar decisions.
  { path: "decisionCheck.list", match: dec },
  { path: "decisionCheck.similar", match: ws },
  // Enterprise (H7): a team's page lists the decisions it owns.
  teamOwned,
  // Public Premises: notices at Finalize, the reasons page and the picker.
  { path: "decision.recheck", match: dec },
  { path: "reasons.list", match: ws },
  { path: "premise.useTargets" },
  sharedWithGuest,
  ...pulse,
];

// Open questions (FR-4 to FR-8): the strip, the counts and the thread's badges.
const question: LiveTarget[] = [
  { path: "question.listByDiscussion", match: disc },
  { path: "question.openCount", match: ws },
  { path: "comment.listByDiscussion", match: disc },
  { path: "decisionInsights.health", match: ws },
  { path: "decisionInsights.healthForHome" },
  { path: "home.needsYou" },
  ...pulse,
];

// Real time (H3 TDD, Live updates). Message lists are not refetched by rules
// (that would refetch every loaded page): the open view appends through
// message.since on message.created and refetches message.get on message.updated.
const conversation: LiveTarget[] = [
  { path: "conversation.list", match: ws },
  { path: "conversation.get", match: conv },
  { path: "channel.browse", match: ws },
  { path: "channel.members", match: conv },
  { path: "search.query" },
  // Enterprise (H7): a team's page lists its channels, a channel its teams.
  { path: "team.get", match: ws },
  // Channels created, changed and archived are audit entries.
  auditCount,
  sharedWithGuest,
  { path: "team.inChannel", match: conv },
];

const presence: LiveTarget[] = [
  { path: "presence.statuses", match: ws },
  { path: "presence.list", match: ws },
  { path: "workspace.listMembers", match: ws },
  { path: "direct.candidates", match: ws },
  // The account menu's own status (H3 row 5).
  { path: "presence.mine" },
];

const membership: LiveTarget[] = [
  { path: "workspace.listMembers", match: ws },
  { path: "workspace.getById", match: ws },
  { path: "workspace.listForUser" },
  { path: "workspace.searchMentionMembers", match: ws },
  // People join #general and leave every conversation with the workspace (H3 FR-8, FR-67).
  { path: "conversation.list", match: ws },
  { path: "channel.browse", match: ws },
  { path: "channel.members" },
  { path: "direct.candidates", match: ws },
  { path: "presence.statuses", match: ws },
  // Enterprise (H7): guests, teams, what the member may do, and the counts of
  // members Require SSO would change.
  { path: "guest.list", match: ws },
  { path: "audit.filterOptions", match: ws },
  { path: "guest.labels", match: ws },
  sharedWithGuest,
  { path: "team.list", match: ws },
  { path: "team.get", match: ws },
  { path: "team.memberships", match: ws },
  { path: "permissions.mine", match: ws },
  { path: "permissions.explain", match: ws },
  { path: "sso.get", match: ws },
  { path: "scim.get", match: ws },
  ...pulse,
];

// Knowledge (H4 TDD, Live updates). A page's content reaches an open editor
// on the page channel, not through these rules; they refresh everything
// around it (meta, tree, backlinks, embeds, search).
const pageChanged: LiveTarget[] = [
  { path: "page.tree", match: ws },
  { path: "page.children" },
  { path: "page.get", match: pg },
  { path: "page.list", match: ws },
  { path: "pageLink.backlinks" },
  { path: "pageLink.forDecision" },
  { path: "pageTemplate.list", match: ws },
  { path: "search.query" },
  { path: "saved.list" },
  { path: "home.needsYou" },
  // A row renamed, trashed or restored from its own page (FR-46).
  { path: "database.rows" },
  { path: "database.row", match: { rowId: "g" } },
  sharedWithGuest,
  // Page events show in the activity feed (FR-70).
  ...pulse,
];

const pageContent: LiveTarget[] = [
  { path: "page.get", match: pg },
  { path: "pageLink.backlinks" },
  { path: "pageLink.decisionsFrom", match: pg },
  { path: "pageLink.embeds", match: pg },
  { path: "pageLink.forDecision" },
  { path: "meeting.items", match: pg },
  { path: "pageTask.forDecision" },
  { path: "search.query" },
  // An open "Compare with current" follows the page (H4 row 7, FR-41).
  { path: "pageHistory.diff", match: pg },
  // The page's files, for file cards another editor just added (row 3, FR-19).
  { path: "attachment.forPage", match: pg },
];

// Work (H5 TDD, Live updates). Task, project, cycle and GitHub changes made
// by rules, webhooks and the sweep carry no `by`, so every tab announces them.
const taskChanged: LiveTarget[] = [
  { path: "task.get", match: tk },
  { path: "task.list", match: ws },
  { path: "task.board", match: ws },
  { path: "task.history", match: tk },
  { path: "task.mine" },
  // A prefix change (no i) re-keys every task (row 2, FR-2).
  { path: "task.prefix", match: ws },
  { path: "delivery.forDecision", match: dec },
  { path: "delivery.chips", match: ws },
  { path: "project.list", match: ws },
  { path: "project.get", match: pj },
  { path: "cycle.list", match: ws },
  { path: "cycle.get", match: ws },
  { path: "cycle.report", match: ws },
  { path: "why.forTask", match: tk },
  { path: "why.lookup" },
  { path: "search.query" },
  { path: "home.needsYou" },
  // Enterprise (H7): a team's page lists the tasks it owns.
  teamOwned,
  // Created, completed and deleted tasks show in the activity feed (FR-76).
  ...pulse,
];

const projectChanged: LiveTarget[] = [
  { path: "project.list", match: ws },
  { path: "project.get", match: pj },
  { path: "delivery.forDecision" },
  { path: "task.list", match: ws },
  // Cards show their project's name and icon (row 5).
  { path: "task.board", match: ws },
  { path: "search.query" },
  ...pulse,
];

const cycleChanged: LiveTarget[] = [
  { path: "cycle.list", match: ws },
  { path: "cycle.get", match: ws },
  { path: "cycle.report", match: ws },
  { path: "cycle.trend", match: ws },
  { path: "cycle.settings", match: ws },
  { path: "task.list", match: ws },
  { path: "task.board", match: ws },
  ...pulse,
];

const githubChanged: LiveTarget[] = [
  { path: "github.status", match: ws },
  { path: "github.connection", match: ws },
  { path: "github.repositories", match: ws },
  { path: "github.linksForTask", match: tk },
  { path: "github.linksForDecision", match: dec },
  // Link history lines ("Pull request #118 linked by GitHub", FR-16).
  { path: "task.history", match: tk },
  { path: "delivery.forDecision", match: dec },
  { path: "task.list", match: ws },
  { path: "task.board", match: ws },
  { path: "why.forTask", match: tk },
  { path: "why.lookup" },
  // Publishing ADRs updates the connection (FR-75): last pull request and folder.
  { path: "adr.publishStatus", match: ws },
  { path: "adr.publishTargets", match: ws },
  ...pulse,
];

const workspace: LiveTarget[] = [
  { path: "workspace.listForUser" },
  { path: "workspace.getById", match: ws },
  { path: "home.needsYou" },
  { path: "home.recentDecisions" },
  { path: "home.reasons" },
  { path: "preferences.get" },
  // Who can create channels (H3 FR-9) is a workspace setting.
  { path: "channel.creationPolicy", match: ws },
  // It is also the CREATE_CHANNEL capability (H7 FR-14).
  ...permissions,
  ...pulse,
];

// Enterprise (H7 TDD, Live updates; FR-76).
const teamChanged: LiveTarget[] = [
  { path: "team.list", match: ws },
  // The page is opened by handle, so it follows the workspace.
  { path: "team.get", match: ws },
  { path: "team.owned", match: tm },
  { path: "team.memberships", match: ws },
  { path: "team.inChannel", match: ws },
  // "via @platform" follows a renamed handle.
  { path: "channel.members", match: ws },
  { path: "team.mentionable", match: ws },
  ...permissions,
  { path: "audit.filterOptions", match: ws },
  // Team events show in the activity feed (FR-78).
  ...pulse,
];

const guestChanged: LiveTarget[] = [
  { path: "guest.list", match: ws },
  sharedWithGuest,
  { path: "guest.labels", match: ws },
  { path: "workspace.listMembers", match: ws },
  // The guest's own pages, when what is shared with them changes.
  { path: "conversation.list", match: ws },
  { path: "page.tree", match: ws },
  { path: "decision.getById", match: ws },
  // What they have open closes, or opens, as it is unshared or shared.
  { path: "conversation.get", match: ws },
  { path: "channel.members", match: ws },
  { path: "page.get" },
  { path: "pageComment.list" },
  { path: "dissent.list", match: ws },
];

export const LIVE_RULES: Record<LiveKind, LiveTarget[] | typeof EVERYTHING> = {
  "workspace.created": workspace,
  "workspace.updated": workspace,
  "workspace.deleted": workspace,
  "membership.added": membership,
  "membership.role": membership,
  // A removed member stops owning decisions (FR-20): health's "No owner" moves.
  "membership.removed": [...membership, { path: "decisionInsights.health", match: ws }, { path: "decisionInsights.healthForHome" }, { path: "decisionInsights.timeline", match: ws }],
  "membership.owner": membership,
  "invite.changed": [{ path: "invite.list", match: ws }],
  "discussion.created": [...discussionThread, { path: "saved.list" }, { path: "attachment.storageUsage", match: ws }],
  "discussion.updated": [...discussionThread, { path: "discussion.history", match: disc }, { path: "saved.list" }, { path: "attachment.storageUsage", match: ws }],
  "discussion.deleted": [...discussionThread, { path: "saved.list" }, { path: "attachment.storageUsage", match: ws }],
  "discussion.followed": [{ path: "follow.get", match: disc }, { path: "discussion.context", match: disc }],
  "discussion.reacted": [{ path: "reaction.forDiscussion", match: disc }],
  "comment.created": [...discussionThread, { path: "attachment.storageUsage", match: ws }],
  "comment.updated": [...discussionThread, { path: "comment.history" }, { path: "pin.list", match: disc }, { path: "attachment.storageUsage", match: ws }],
  // A deleted comment takes its question with it (FR-8).
  "comment.deleted": [...discussionThread, { path: "pin.list", match: disc }, { path: "saved.list" }, { path: "attachment.storageUsage", match: ws }, { path: "question.listByDiscussion", match: disc }, { path: "question.openCount", match: ws }],
  "comment.pinned": [{ path: "pin.list", match: disc }, { path: "comment.listByDiscussion", match: disc }, ...pulse],
  "comment.reacted": [{ path: "reaction.forDiscussion", match: disc }],
  // A promoted reply shows "Promoted to a decision" (FR-1).
  "decision.proposed": [...decision, { path: "comment.listByDiscussion", match: disc }, { path: "question.listByDiscussion", match: disc }, { path: "question.openCount", match: ws }],
  "decision.edited": [...decision, { path: "attachment.storageUsage", match: ws }],
  "decision.finalized": decision,
  "decision.replaced": decision,
  // A deleted proposal drops its reply's "Promoted to a decision" badge.
  "decision.deleted": [...decision, { path: "attachment.storageUsage", match: ws }, { path: "question.listByDiscussion", match: ws }],
  "decision.review": decision,
  // A link shows on both decisions: its list refreshes across the workspace.
  "decision.linked": [...decision, { path: "decisionLink.list", match: ws }, { path: "decisionLink.candidates", match: ws }],
  "question.changed": question,
  "views.changed": [{ path: "savedView.list" }],
  // Real time (H3 TDD, Live updates).
  "conversation.changed": conversation,
  "conversation.read": [{ path: "conversation.list" }, sharedWithGuest, { path: "notification.listForUser" }, { path: "home.needsYou" }],
  "message.created": [{ path: "conversation.list", match: ws }, sharedWithGuest, { path: "home.needsYou" }, ...catchUp],
  "message.updated": [{ path: "conversation.list", match: ws }, { path: "search.query" }, { path: "message.history", match: msg }],
  // Listeners only (the typing line); nothing refetches.
  typing: [],
  "presence.changed": presence,
  "poll.changed": [{ path: "poll.get", match: poll }, { path: "comment.listByDiscussion", match: disc }, auditCount],
  "schedule.changed": [{ path: "schedule.list" }, { path: "schedule.count" }],
  "reminder.changed": [{ path: "reminder.list" }, { path: "home.needsYou" }],
  "push.changed": [{ path: "push.devices" }, { path: "push.settings" }],
  // Knowledge (H4 TDD, Live updates).
  "page.changed": pageChanged,
  "page.content": [...pageContent, ...catchUp],
  "page.comments": [{ path: "pageComment.list", match: pg }, { path: "pageComment.counts", match: pg }],
  // A named version is also an activity event (FR-40, FR-70).
  "page.versions": [{ path: "pageHistory.list", match: pg }, { path: "activity.listByWorkspace", match: ws }, auditCount],
  // Personal: the member's own action items.
  "page.tasks": [{ path: "pageTask.mine" }, { path: "home.needsYou" }, { path: "task.mine" }],
  "database.changed": [{ path: "database.get", match: db }, { path: "database.rows", match: db }, { path: "database.row", match: db }],
  "templates.changed": [{ path: "pageTemplate.list", match: ws }],
  // Work (H5 TDD, Live updates).
  "task.changed": taskChanged,
  "task.comments": [{ path: "taskComment.list", match: tk }, { path: "task.history", match: tk }],
  // Personal: the member's own tasks.
  "tasks.mine": [{ path: "task.mine" }, { path: "home.needsYou" }],
  "project.changed": projectChanged,
  "cycle.changed": cycleChanged,
  "github.changed": githubChanged,
  "automation.changed": [{ path: "automation.list", match: ws }, { path: "automation.get", match: ws }, { path: "automation.runs", match: ws }, ...pulse],
  // Intelligence (H6 TDD, Live updates).
  "intelligence.changed": [
    { path: "intelligence.state", match: ws },
    { path: "intelligence.settings", match: ws },
    { path: "intelligence.usage", match: ws },
    { path: "catchUp.cachedBrief", match: ws },
    { path: "catchUp.changes", match: ws },
    { path: "decisionCheck.list" },
    ...pulse,
  ],
  // A request was made: usage and the requests left today.
  "intelligence.usage": [{ path: "intelligence.usage", match: ws }, { path: "intelligence.state", match: ws }],
  // Personal: caught up, or the visit window moved; the cards change at once.
  "catchup.changed": [...catchUp, { path: "catchUp.homeCards" }],
  // Personal: a new brief was saved; the member's other tabs show it.
  "catchup.brief": [{ path: "catchUp.cachedBrief", match: ws }],
  "decision.checked": [{ path: "decisionCheck.list", match: dec }, { path: "decision.getById", match: dec }],
  // Enterprise (H7 TDD, Live updates).
  "team.changed": teamChanged,
  "permissions.changed": permissions,
  "guest.changed": guestChanged,
  "audit.appended": [auditCount],
  "apitoken.changed": [{ path: "apiToken.listMine" }, { path: "apiToken.listWorkspace", match: ws }],
  "webhook.changed": [
    { path: "webhook.list", match: ws },
    { path: "webhook.get", match: { endpointId: "x" } },
    { path: "webhook.deliveries", match: { endpointId: "x" } },
    { path: "webhook.delivery" },
  ],
  "import.changed": [{ path: "importer.list", match: ws }, { path: "importer.get", match: { jobId: "x" } }],
  "sso.changed": [{ path: "sso.get", match: ws }, { path: "scim.get", match: ws }],
  // The person it concerns also reconnects, which refreshes everything they see.
  "twostep.changed": [
    { path: "workspace.listForUser" }, { path: "workspace.getById", match: ws },
    { path: "twoStepRule.get", match: ws }, { path: "twoStepRule.people", match: ws },
    { path: "security.twoStep" },
  ],
  "data.changed": [{ path: "dataControls.get", match: ws }, { path: "dataControls.exports", match: ws }, { path: "audit.exports", match: ws }],
  // Public Premises (TDD, Live updates).
  "decision.reopened": decision,
  "decision.kept": decision,
  // Personal: the curator's queue and screens, and the card on Home.
  "premise.curator": [
    { path: "premiseCurator.queue" },
    { path: "premiseCurator.finding", match: { findingId: "x" } },
    { path: "premiseCurator.drafts" },
    { path: "premiseCurator.published" },
    { path: "premiseCurator.impact" },
    { path: "home.needsYou" },
  ],
  "notification.created": [{ path: "notification.listForUser" }, { path: "home.needsYou" }],
  "notification.read": [{ path: "notification.listForUser" }, { path: "home.needsYou" }],
  "saved.changed": [{ path: "saved.list" }, { path: "saved.idsInWorkspace" }],
  "home.dismissed": [{ path: "home.needsYou" }, { path: "notification.listForUser" }],
  "profile.changed": EVERYTHING,
  "preferences.changed": [{ path: "preferences.get" }, { path: "preferences.notificationLevels" }, { path: "digest.preferences" }, { path: "digest.preview" }, { path: "intelligence.state" }],
  "session.changed": [{ path: "security.sessions" }, { path: "security.log" }, { path: "security.twoStep" }, { path: "security.emailChange" }, { path: "security.connections" }, { path: "auth.me" }],
};

type QueryKeyLike = readonly unknown[];

// Whether a tRPC query key ([["router","proc"], { input, type }]) is affected.
export function keyMatches(key: QueryKeyLike, target: LiveTarget, notice: LiveNotice): boolean {
  const path = Array.isArray(key[0]) ? (key[0] as string[]).join(".") : null;
  if (path !== target.path) return false;
  if (!target.match) return true;
  const input = (key[1] as { input?: Record<string, unknown> } | undefined)?.input ?? {};
  return Object.entries(target.match).every(([field, from]) => {
    const expected = from ? notice[from] : undefined;
    // A notice without the id cannot narrow: refresh every query on that path.
    return expected === undefined || input[field] === undefined || input[field] === expected;
  });
}

// Whether a notice is a change that Catch me up counts (Home's cards).
export function catchUpCounts(notice: LiveNotice): boolean {
  const rule = LIVE_RULES[notice.k];
  return notice.k !== "catchup.changed" && rule !== EVERYTHING && rule.some((target) => target.path === "catchUp.changes");
}

export function affects(notice: LiveNotice) {
  const rule = LIVE_RULES[notice.k];
  return (key: QueryKeyLike) => rule === EVERYTHING || rule.some((target) => keyMatches(key, target, notice));
}
