import { z } from "zod";

import { decisionTypeSchema } from "./decision";

const id = z.string().cuid();
// API and SCIM token ids are the 12-character public part of the token.
const tokenId = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const cursor = z.string().min(1).max(200).optional();

// Enterprise (H7 TDD, APIs; FRD FR-1 to FR-80): every input of the H7
// routers (final from row 1), the output types the UI rows build against
// before the services exist, and the REST API's response schemas.

// ---------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------

export const CAPABILITY_KEYS = [
  "CREATE_DISCUSSION", "PROPOSE_DECISION", "FINALIZE_DECISION", "CREATE_CHANNEL", "CREATE_PAGE", "INVITE_MEMBERS",
  "INVITE_GUESTS", "MANAGE_TEAMS", "USE_API", "VIEW_AUDIT_LOG", "MANAGE_INTEGRATIONS", "IMPORT_DATA", "EXPORT_WORKSPACE",
] as const;
export const CAPABILITY_ROLES = ["MEMBER", "ADMIN", "OWNER", "NOBODY"] as const;
export const GRANT_SCOPES = ["ALL", "TEAM_OWN"] as const;
export const GUEST_GRANT_KINDS = ["CHANNEL", "PAGE", "DECISION"] as const;
export const GUEST_ACCESS = ["READ", "COMMENT", "PARTICIPATE"] as const;
export const ACTION_VIAS = ["APP", "API", "SCIM", "IMPORT", "AUTOMATION", "SYSTEM"] as const;
export const AUDIT_AREAS = ["ACCESS", "INTEGRATIONS", "SECURITY", "DATA"] as const;
export const AUDIT_LOG_AREA_KEYS = ["members", "decisions", "conversations", "knowledge", "work", "integrations", "security", "data"] as const;
export const API_SCOPES = ["read", "discussions:write", "decisions:write", "audit:read"] as const;
export const PERSONAL_TOKEN_SCOPES = ["read", "discussions:write", "decisions:write"] as const;
export const WORKSPACE_TOKEN_SCOPES = ["read", "audit:read"] as const;
export const TOKEN_EXPIRY_CHOICES = [30, 90, 365] as const;
export const IMPORT_KINDS = ["MARKDOWN", "CSV_DATABASE", "CSV_TASKS", "NOTION"] as const;
export const IMPORT_STATUSES = ["RUNNING", "COMPLETED", "CANCELLED", "UNDONE"] as const;
export const EXPORT_KINDS = ["WORKSPACE", "AUDIT"] as const;
export const EXPORT_STATUSES = ["QUEUED", "BUILDING", "READY", "FAILED", "EXPIRED"] as const;
export const MESSAGE_RETENTION_CHOICES = [30, 90, 365, 730] as const;
export const AUDIT_RETENTION_CHOICES = [365, 730] as const;
export const WEBHOOK_DELIVERY_STATUSES = ["PENDING", "DELIVERED", "FAILED"] as const;

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export type CapabilityRole = (typeof CAPABILITY_ROLES)[number];
export type GrantScope = (typeof GRANT_SCOPES)[number];
export type GuestGrantKind = (typeof GUEST_GRANT_KINDS)[number];
export type GuestAccess = (typeof GUEST_ACCESS)[number];
export type ActionVia = (typeof ACTION_VIAS)[number];
export type AuditArea = (typeof AUDIT_AREAS)[number];
export type AuditLogAreaKey = (typeof AUDIT_LOG_AREA_KEYS)[number];
export type ApiScope = (typeof API_SCOPES)[number];
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ExportStatus = (typeof EXPORT_STATUSES)[number];
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

// How a person holds a capability (FR-18): "role:ADMIN", "grant:person", "grant:team:<id>".
export type Authority = `role:${"OWNER" | "ADMIN" | "MEMBER"}` | "grant:person" | `grant:team:${string}`;

const workspaceInput = z.object({ workspaceId: id });

// ---------------------------------------------------------------------------
// Permissions (FR-14 to FR-19; rows 1 and 3)
// ---------------------------------------------------------------------------

export const permissionsMineInputSchema = workspaceInput;
export const permissionsMatrixInputSchema = workspaceInput;
export const setLowestRoleInputSchema = z.object({
  workspaceId: id,
  capability: z.enum(CAPABILITY_KEYS),
  lowestRole: z.enum(CAPABILITY_ROLES),
});
export const grantTargetSchema = z.union([z.object({ teamId: id }).strict(), z.object({ userId: id }).strict()]);
export const addGrantInputSchema = z.object({
  workspaceId: id,
  capability: z.enum(CAPABILITY_KEYS),
  target: grantTargetSchema,
  scope: z.enum(GRANT_SCOPES).default("ALL"),
});
export const removeGrantInputSchema = z.object({ grantId: id });
export const explainPermissionsInputSchema = z.object({ workspaceId: id, userId: id });

export type CapabilityReason =
  | { kind: "role"; role: "OWNER" | "ADMIN" | "MEMBER" }
  | { kind: "grant"; teamId: string | null; teamHandle: string | null; scope: GrantScope }
  | { kind: "none" };

// One capability for one person: yes or no and why (FR-19).
export type CapabilityExplainRow = {
  capability: CapabilityKey;
  allowed: boolean;
  // Limited to the team's own decisions (FINALIZE_DECISION team grants).
  teamOwnOnly: string[];
  reasons: CapabilityReason[];
};

// permissions.mine (complete in row 1) and permissions.explain.
export type CapabilityExplain = {
  workspaceId: string;
  userId: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  capabilities: CapabilityExplainRow[];
  // The Organization pages this person may open (FR-1).
  pages: string[];
};

export type CapabilityGrantView = {
  id: string;
  capability: CapabilityKey;
  scope: GrantScope;
  target: { kind: "team"; teamId: string; handle: string; name: string; archived: boolean } | { kind: "person"; userId: string; label: string };
  createdAt: Date;
};

// One matrix row (F3.1).
export type CapabilityRow = {
  capability: CapabilityKey;
  label: string;
  description: string;
  lowestRole: CapabilityRole;
  defaultLowest: CapabilityRole;
  allowedLowest: CapabilityRole[];
  grantable: "teams+people" | "people" | "none";
  grants: CapabilityGrantView[];
};

export type PermissionsMatrix = {
  canEdit: boolean;
  rows: CapabilityRow[];
  // The active teams a capability can be granted to.
  teams: Array<{ id: string; handle: string; name: string }>;
  grantCount: number;
  grantLimit: number;
};

// ---------------------------------------------------------------------------
// Teams (FR-7 to FR-13; row 2)
// ---------------------------------------------------------------------------

export const teamHandleSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,30}$/, "Use 2 to 30 letters, numbers, dashes or underscores.");
const teamName = z.string().trim().min(1).max(60);
const teamDescription = z.string().trim().max(280);

export const listTeamsInputSchema = z.object({ workspaceId: id, archived: z.boolean().optional() });
export const getTeamInputSchema = z.object({ workspaceId: id, handle: teamHandleSchema });
export const createTeamInputSchema = z.object({
  workspaceId: id,
  name: teamName,
  handle: teamHandleSchema,
  description: teamDescription.optional(),
  memberIds: z.array(id).max(500).default([]),
  leadIds: z.array(id).max(500).default([]),
});
export const updateTeamInputSchema = z.object({
  teamId: id,
  name: teamName.optional(),
  handle: teamHandleSchema.optional(),
  description: teamDescription.nullable().optional(),
}).refine((value) => value.name !== undefined || value.handle !== undefined || value.description !== undefined, { message: "Provide at least one field to edit." });
export const setTeamArchivedInputSchema = z.object({ teamId: id, archived: z.boolean() });
export const addTeamMembersInputSchema = z.object({ teamId: id, userIds: z.array(id).min(1).max(500), lead: z.boolean().optional() });
export const removeTeamMemberInputSchema = z.object({ teamId: id, userId: id });
export const setTeamLeadInputSchema = z.object({ teamId: id, userId: id, lead: z.boolean() });
export const mentionableTeamsInputSchema = z.object({ workspaceId: id, query: z.string().trim().max(30).default("") });
export const teamChannelInputSchema = z.object({ teamId: id, conversationId: id });
export const teamMembershipsInputSchema = z.object({ workspaceId: id });
export const teamsInChannelInputSchema = z.object({ workspaceId: id, conversationId: id });
export const teamOwnedInputSchema = z.object({
  teamId: id,
  kind: z.enum(["decisions", "tasks"]),
  status: z.string().max(30).optional(),
  cursor,
});

export type TeamSummary = { id: string; handle: string; name: string; memberCount: number; archived: boolean };

export type TeamMemberView = { userId: string; label: string; username: string; avatarKey: string | null; isLead: boolean; addedAt: Date };

// A row of the directory: its leads, and whether the viewer is in it.
export type TeamListItem = TeamSummary & { description: string | null; leads: TeamMemberView[]; mine: boolean };

// One person's place in an active team (the chips on the Members page).
export type TeamMembership = { teamId: string; userId: string; isLead: boolean };

export type TeamView = TeamSummary & {
  workspaceId: string;
  description: string | null;
  leads: TeamMemberView[];
  members: TeamMemberView[];
  channels: Array<{ id: string; name: string; kind: "PUBLIC_CHANNEL" | "PRIVATE_CHANNEL" }>;
  // Edit and archive (Manage teams).
  canManage: boolean;
  // Add, remove and make leads (Manage teams, or a lead of this team).
  canManageMembers: boolean;
  createdAt: Date;
  updatedAt: Date;
};

// The decisions or tasks a team owns (the team page's tabs, FR-12).
export type TeamOwnedItem = { kind: "decision" | "task"; id: string; ref: string | null; title: string; status: string; href: string; updatedAt: Date };
export type TeamOwnedPage = { items: TeamOwnedItem[]; nextCursor: string | null };

export type ListTeamsInput = z.infer<typeof listTeamsInputSchema>;
export type GetTeamInput = z.infer<typeof getTeamInputSchema>;
export type CreateTeamInput = z.infer<typeof createTeamInputSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamInputSchema>;
export type SetTeamArchivedInput = z.infer<typeof setTeamArchivedInputSchema>;
export type AddTeamMembersInput = z.infer<typeof addTeamMembersInputSchema>;
export type RemoveTeamMemberInput = z.infer<typeof removeTeamMemberInputSchema>;
export type SetTeamLeadInput = z.infer<typeof setTeamLeadInputSchema>;
export type MentionableTeamsInput = z.infer<typeof mentionableTeamsInputSchema>;
export type TeamChannelInput = z.infer<typeof teamChannelInputSchema>;
export type TeamsInChannelInput = z.infer<typeof teamsInChannelInputSchema>;
export type TeamOwnedInput = z.infer<typeof teamOwnedInputSchema>;

export type TeamMentionItem = { id: string; handle: string; name: string; memberCount: number; tooLarge: boolean };

// ---------------------------------------------------------------------------
// Guests (FR-20 to FR-26; row 4)
// ---------------------------------------------------------------------------

export const guestGrantInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CHANNEL"), targetId: id, access: z.literal("PARTICIPATE").default("PARTICIPATE") }),
  z.object({ kind: z.literal("PAGE"), targetId: id, access: z.enum(["READ", "COMMENT"]).default("READ") }),
  z.object({ kind: z.literal("DECISION"), targetId: id, access: z.literal("PARTICIPATE").default("PARTICIPATE") }),
]);
export type GuestGrantInput = z.infer<typeof guestGrantInputSchema>;

export const listGuestsInputSchema = workspaceInput;
export const inviteGuestInputSchema = z.object({
  workspaceId: id,
  emailOrUsername: z.string().trim().min(1).max(320),
  grants: z.array(guestGrantInputSchema).min(1).max(50),
  // 1 to 365 days ahead (checked on the server against its clock).
  expiresAt: z.coerce.date().optional(),
  note: z.string().trim().max(500).optional(),
});
export const addGuestGrantInputSchema = z.object({ workspaceId: id, userId: id, grant: guestGrantInputSchema });
export const removeGuestGrantInputSchema = z.object({ workspaceId: id, grantId: id });
export const setGuestExpiryInputSchema = z.object({ workspaceId: id, userId: id, expiresAt: z.coerce.date().nullable() });
export const guestMemberInputSchema = z.object({ workspaceId: id, userId: id });
export const revokeGuestInviteInputSchema = z.object({ workspaceId: id, inviteId: id });
export const sharedWithMeInputSchema = workspaceInput;
export const guestLabelsInputSchema = workspaceInput;
export const guestGrantTargetsInputSchema = z.object({ workspaceId: id, query: z.string().trim().max(100).default("") });

export type GuestGrantView = {
  id: string;
  kind: GuestGrantKind;
  access: GuestAccess;
  target: { id: string; title: string; href: string; available: boolean };
  grantedAt: Date;
};

export type GuestView = {
  userId: string;
  label: string;
  username: string;
  avatarKey: string | null;
  emailDomain: string | null;
  invitedBy: { id: string | null; label: string } | null;
  grants: GuestGrantView[];
  expiresAt: Date | null;
  lastActiveAt: Date | null;
  joinedAt: Date;
};

// label: the address, or @username when they were invited by username (their
// address is theirs to share). expiresAt is the link's end.
export type PendingGuestInviteView = { inviteId: string; label: string; email: string | null; grantCount: number; expiresAt: Date; createdAt: Date };

// A single-use link, emailed when email is on; the guest joins by opening
// it. A full member is refused (FR-21).
export type GuestInviteResult = { inviteId: string; url: string; emailed: boolean };

export type SharedWithMeView = {
  workspace: { id: string; name: string };
  channels: Array<{ id: string; name: string; unread: number }>;
  pages: Array<{ id: string; title: string; icon: string | null; access: "READ" | "COMMENT" }>;
  decisions: Array<{ id: string; number: number | null; question: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" }>;
  expiresAt: Date | null;
};

// Who shows a "Guest" label beside their name (FR-23): the workspace's guests,
// and people who were guests and have left. A guest is told only about those
// they can already see in what is shared with them.
export type GuestLabelsView = { guests: Array<{ userId: string; username: string }> };

export type GuestGrantTarget = { kind: GuestGrantKind; id: string; title: string; subtitle: string | null; private: boolean };

// ---------------------------------------------------------------------------
// Audit log (FR-27 to FR-31; row 5)
// ---------------------------------------------------------------------------

export const auditFiltersSchema = z.object({
  people: z.array(id).max(20).optional(),
  teamId: id.optional(),
  area: z.enum(AUDIT_LOG_AREA_KEYS).optional(),
  actions: z.array(z.string().regex(/^[A-Z_]{3,40}$/)).max(50).optional(),
  item: z.string().trim().max(200).optional(),
  via: z.array(z.enum(ACTION_VIAS)).max(6).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).default({});
export type AuditFilters = z.infer<typeof auditFiltersSchema>;

export const listAuditInputSchema = z.object({ workspaceId: id, filters: auditFiltersSchema, cursor });
export const auditFilterOptionsInputSchema = workspaceInput;
// How many entries matching the filters are newer than `since` (a page's `head`, FR-31).
export const auditNewCountInputSchema = z.object({ workspaceId: id, filters: auditFiltersSchema, since: z.string().min(1).max(200) });
export const AUDIT_EXPORT_FORMATS = ["csv", "jsonl"] as const;
export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number];
export const exportAuditInputSchema = z.object({ workspaceId: id, filters: auditFiltersSchema, format: z.enum(AUDIT_EXPORT_FORMATS) });
export const auditExportsInputSchema = workspaceInput;

export type AuditEntry = {
  id: string;
  source: "activity" | "admin";
  at: Date;
  actor: {
    id: string | null;
    label: string;
    // The role at the time (admin events) and now.
    role: string | null;
    roleNow: string | null;
    teams: Array<{ id: string; handle: string }>;
    guest: boolean;
    // A guest's email domain (FR-23).
    emailDomain: string | null;
    avatarKey: string | null;
  };
  via: { kind: ActionVia; label: string | null };
  area: AuditLogAreaKey;
  action: string;
  // What happened, after the actor's name: "granted Finalize decisions to @architecture".
  sentence: string;
  target: { type: string; id: string | null; label: string | null; href: string | null };
  // Admin events only: changed values, IP and device.
  details?: { values: Record<string, unknown> | null; ip: string | null; device: string | null };
};

// head: where the newest entry of this page stands (the time of the answer
// when nothing matches), for newCount.
export type AuditPage = { entries: AuditEntry[]; nextCursor: string | null; head: string };

// Counted up to 100; the page shows "99+ new events" beyond that.
export type AuditNewCount = { count: number };

export type AuditFilterOptions = {
  // Members, guests, and people who left but still have entries.
  people: Array<{ id: string; label: string; status: "member" | "guest" | "left" }>;
  teams: Array<{ id: string; handle: string; name: string }>;
  actions: Record<AuditLogAreaKey, string[]>;
};

export type AuditExportResult = { download: { url: string; rows: number } } | { exportId: string };

// ---------------------------------------------------------------------------
// API tokens and the REST API (FR-32 to FR-40; row 6)
// ---------------------------------------------------------------------------

const tokenName = z.string().trim().min(1).max(60);
const tokenExpiry = z.union([z.literal(30), z.literal(90), z.literal(365)]);

export const listMyTokensInputSchema = z.object({}).optional();
export const createPersonalTokenInputSchema = z.object({
  name: tokenName,
  workspaceIds: z.union([z.array(id).min(1).max(50), z.literal("all")]),
  scopes: z.array(z.enum(PERSONAL_TOKEN_SCOPES)).min(1).max(3),
  expiresInDays: tokenExpiry,
});
export type CreatePersonalTokenInput = z.infer<typeof createPersonalTokenInputSchema>;
export const revokeMyTokenInputSchema = z.object({ tokenId });
export const listWorkspaceTokensInputSchema = workspaceInput;
export const createWorkspaceTokenInputSchema = z.object({
  workspaceId: id,
  name: tokenName,
  scopes: z.array(z.enum(WORKSPACE_TOKEN_SCOPES)).min(1).max(2),
  expiresInDays: tokenExpiry,
});
export type CreateWorkspaceTokenInput = z.infer<typeof createWorkspaceTokenInputSchema>;
export const revokeWorkspaceTokenInputSchema = z.object({ workspaceId: id, tokenId });

export type ApiTokenView = {
  id: string;
  kind: "PERSONAL" | "WORKSPACE" | "SCIM";
  name: string;
  // "cmns_pat_ab12…"
  prefix: string;
  lastFour: string;
  scopes: ApiScope[];
  workspaces: Array<{ id: string; name: string }> | "all";
  owner: { id: string | null; label: string } | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  // A personal token an admin revoked for this workspace only.
  blockedHere?: boolean;
  // listMine only: the names of the owner's workspaces where an admin revoked it.
  blockedIn?: string[];
};

// The workspace API page: its own tokens, and members' personal tokens that
// reach it (their `workspaces` never names another workspace).
export type WorkspaceTokensView = { workspaceTokens: ApiTokenView[]; personalTokens: ApiTokenView[] };

// Shown once, at creation.
export type CreatedToken = { token: ApiTokenView; secret: string };

// ---------------------------------------------------------------------------
// Webhooks (FR-41 to FR-48; row 7)
// ---------------------------------------------------------------------------

export const WEBHOOK_EVENT_TYPES = [
  "decision.proposed", "decision.edited", "decision.finalized", "decision.superseded", "decision.deleted",
  "decision.dissent_recorded", "decision.linked", "decision.review_requested", "decision.reviewed",
  "decision.revisited", "decision.outcome_reviewed", "decision.delivered",
  "discussion.created", "discussion.deleted", "comment.created", "question.answered",
  "channel.created", "channel.archived", "poll.closed",
  "page.created", "page.verified",
  "task.created", "task.completed", "project.created", "cycle.completed",
  "member.added", "member.removed", "member.role_changed",
  "team.created", "team.members_changed", "import.completed",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number] | "ping";

const webhookUrl = z.string().trim().url().max(2000);
const webhookEvents = z.array(z.enum(WEBHOOK_EVENT_TYPES)).max(WEBHOOK_EVENT_TYPES.length);

export const listWebhooksInputSchema = workspaceInput;
export const webhookEndpointInputSchema = z.object({ endpointId: id });
export const createWebhookInputSchema = z.object({
  workspaceId: id,
  url: webhookUrl,
  description: z.string().trim().max(200).optional(),
  // Empty: all events.
  events: webhookEvents.default([]),
});
export const updateWebhookInputSchema = z.object({
  endpointId: id,
  url: webhookUrl.optional(),
  description: z.string().trim().max(200).nullable().optional(),
  events: webhookEvents.optional(),
}).refine((value) => value.url !== undefined || value.description !== undefined || value.events !== undefined, { message: "Provide at least one field to edit." });
export type CreateWebhookInput = z.output<typeof createWebhookInputSchema>;
export type UpdateWebhookInput = z.output<typeof updateWebhookInputSchema>;
export const setWebhookEnabledInputSchema = z.object({ endpointId: id, enabled: z.boolean() });
export const webhookDeliveriesInputSchema = z.object({ endpointId: id, cursor });
export const webhookDeliveryInputSchema = z.object({ deliveryId: id });

export type WebhookEndpointView = {
  id: string;
  workspaceId: string;
  url: string;
  description: string | null;
  events: WebhookEventType[];
  status: "active" | "failing" | "off";
  enabled: boolean;
  disabledReason: "failing" | "manual" | null;
  failingSince: Date | null;
  consecutiveFailures: number;
  previousSecretUntil: Date | null;
  createdBy: { id: string | null; label: string };
  createdAt: Date;
  updatedAt: Date;
};

export type WebhookDeliveryView = {
  id: string;
  eventId: string;
  eventType: WebhookEventType;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  lastStatusCode: number | null;
  lastDurationMs: number | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
  // The details drawer (delivery only).
  request?: { headers: Record<string, string>; body: string };
  response?: { status: number | null; headers: Record<string, string>; body: string } | null;
};

// Shown once, at creation and rotation.
export type WebhookSecretResult = { endpoint: WebhookEndpointView; secret: string };

export type WebhookCatalogEntry = { type: WebhookEventType; area: AuditLogAreaKey; description: string };

// ---------------------------------------------------------------------------
// Imports (FR-49 to FR-55; row 8)
// ---------------------------------------------------------------------------

const sourceKey = z.string().min(1).max(1000);
const importTitle = z.string().trim().max(300);
const cellValue = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]);

export const DATABASE_PROPERTY_IMPORT_TYPES = ["text", "number", "date", "checkbox", "select"] as const;

export const importItemInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("page"),
    sourceKey,
    parentKey: sourceKey.optional(),
    title: importTitle,
    // Up to 1 MB of text (FR-49).
    markdown: z.string().max(1024 * 1024),
    importedFrom: z.string().trim().max(200),
  }),
  z.object({
    type: z.literal("database"),
    sourceKey,
    parentKey: sourceKey.optional(),
    title: importTitle,
    properties: z.array(z.object({
      key: z.string().min(1).max(100),
      name: z.string().trim().min(1).max(100),
      type: z.enum(DATABASE_PROPERTY_IMPORT_TYPES),
      options: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
      // A date column whose values carry a time.
      time: z.boolean().optional(),
    })).max(50),
  }),
  z.object({
    type: z.literal("row"),
    sourceKey,
    databaseKey: sourceKey,
    title: importTitle,
    cells: z.record(z.string().max(100), cellValue),
    // The text of the page Notion exported for the row: the row's own page.
    markdown: z.string().max(1024 * 1024).optional(),
  }),
  z.object({
    type: z.literal("task"),
    sourceKey,
    title: z.string().trim().min(1).max(300),
    description: z.string().max(20_000).optional(),
    status: z.string().trim().max(40).optional(),
    assignee: z.string().trim().max(320).optional(),
    due: z.string().trim().max(40).optional(),
    team: z.string().trim().max(31).optional(),
    decisionNumber: z.number().int().positive().optional(),
  }),
]);
export type ImportItemInput = z.infer<typeof importItemInputSchema>;

const importCounts = z.object({
  pages: z.number().int().min(0).max(2000),
  databases: z.number().int().min(0).max(2000),
  rows: z.number().int().min(0).max(20_000),
  tasks: z.number().int().min(0).max(20_000),
});

export const listImportsInputSchema = workspaceInput;
export const startImportInputSchema = z.object({
  workspaceId: id,
  kind: z.enum(IMPORT_KINDS),
  name: z.string().trim().min(1).max(300),
  parentPageId: id.optional(),
  expected: importCounts,
});
export const addImportBatchInputSchema = z.object({
  jobId: id,
  batch: z.number().int().min(1),
  items: z.array(importItemInputSchema).min(1).max(50),
});
export const finishImportInputSchema = z.object({ jobId: id, warnings: z.array(z.string().max(300)).max(200).default([]) });
export const importJobInputSchema = z.object({ jobId: id });
// Where a page or a task came from, for anyone who can read it (FR-54).
export const importSourceInputSchema = z.union([z.object({ workspaceId: id, pageId: id }).strict(), z.object({ workspaceId: id, taskId: id }).strict()]);
export type ImportSource = { kind: ImportKind; by: string; at: Date };

export type ImportJobView = {
  id: string;
  workspaceId: string;
  kind: ImportKind;
  name: string;
  status: ImportStatus;
  parentPageId: string | null;
  expected: z.infer<typeof importCounts>;
  created: z.infer<typeof importCounts>;
  warnings: string[];
  lastBatch: number;
  createdBy: { id: string | null; label: string };
  createdAt: Date;
  completedAt: Date | null;
  undoneAt: Date | null;
  canUndo: boolean;
};

export type ImportBatchResult = { batch: number; created: Array<{ sourceKey: string; kind: "page" | "database" | "row" | "task"; refId: string }> };

// ---------------------------------------------------------------------------
// Single sign-on and SCIM (FR-56 to FR-69; rows 9 and 10)
// ---------------------------------------------------------------------------

export const domainNameSchema = z.string().trim().toLowerCase().min(4).max(253).regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter a domain such as acme.com.");

export const ssoGetInputSchema = workspaceInput;
export const addDomainInputSchema = z.object({ workspaceId: id, domain: domainNameSchema });
export const domainInputSchema = z.object({ workspaceId: id, domainId: id });
export const saveSsoConnectionInputSchema = z.object({
  workspaceId: id,
  issuer: z.string().trim().url().max(500),
  clientId: z.string().trim().min(1).max(300),
  // Omitted keeps the stored secret ("Replace secret" sends a new one).
  clientSecret: z.string().min(1).max(1000).optional(),
  jitEnabled: z.boolean(),
});
export const ssoToggleInputSchema = z.object({ workspaceId: id, enabled: z.boolean() });
export const ssoRequiredInputSchema = z.object({ workspaceId: id, required: z.boolean() });
export const ssoLookupInputSchema = z.object({ email: z.string().trim().toLowerCase().email().max(320) });

export type DomainView = { id: string; domain: string; token: string; record: { name: string; value: string }; verifiedAt: Date | null; lastCheckedAt: Date | null; checkUntil: Date; verifiedElsewhere: boolean };

export type SsoView = {
  workspaceId: string;
  redirectUri: string;
  domains: DomainView[];
  connection: { issuer: string; clientId: string; jitEnabled: boolean; configuredAt: Date; updatedAt: Date } | null;
  test: { testedAt: Date; testedBy: { id: string | null; label: string }; email: string | null } | null;
  enabled: boolean;
  required: boolean;
  // Members whose sign-in Require SSO would change (FR-62).
  affectedMembers: number;
};

// Required two-step (FR-81 to FR-87).
export const twoStepRuleInputSchema = workspaceInput;
export const setTwoStepRuleInputSchema = z.object({ workspaceId: id, required: z.boolean() });

export type TwoStepRuleView = {
  workspaceId: string;
  required: boolean;
  // The owner needs two-step on their own account first.
  ownTwoStep: boolean;
  // People in the workspace, guests included, and how many have no two-step.
  people: number;
  without: number;
  // Whether single sign-on is on, so the page explains who is exempt (FR-83).
  ssoEnabled: boolean;
};

export const scimGetInputSchema = workspaceInput;
export const createScimTokenInputSchema = z.object({ workspaceId: id, name: tokenName });
export const revokeScimTokenInputSchema = z.object({ workspaceId: id, tokenId });

export type ScimView = {
  workspaceId: string;
  baseUrl: string;
  // A verified domain and a saved connection (FR-64).
  requirementsMet: boolean;
  missing: Array<"domain" | "connection">;
  tokens: ApiTokenView[];
};

// ---------------------------------------------------------------------------
// Data retention and export (FR-70 to FR-75; row 11)
// ---------------------------------------------------------------------------

const retentionDays = z.union([z.literal(30), z.literal(90), z.literal(365), z.literal(730)]);

export const dataControlsInputSchema = workspaceInput;
export const setMessageRetentionInputSchema = z.object({ workspaceId: id, days: retentionDays.nullable() });
export const setAuditRetentionInputSchema = z.object({ workspaceId: id, days: z.union([z.literal(365), z.literal(730)]) });
export const startExportInputSchema = workspaceInput;
export const listExportsInputSchema = workspaceInput;
export const downloadExportInputSchema = z.object({ exportId: id });

export type ExportView = {
  id: string;
  kind: ExportKind;
  status: ExportStatus;
  requestedBy: { id: string | null; label: string };
  sizeBytes: number | null;
  error: string | null;
  createdAt: Date;
  completedAt: Date | null;
  expiresAt: Date | null;
};

export type DataControlsView = {
  workspaceId: string;
  messageRetentionDays: number | null;
  retentionStartsAt: Date | null;
  retentionRunAt: Date | null;
  auditRetentionDays: number;
  storageConfigured: boolean;
  canManage: boolean;
  canExport: boolean;
  exports: ExportView[];
};

// ---------------------------------------------------------------------------
// REST API v1 responses (FR-35 to FR-37; row 6). Times are ISO 8601 UTC.
// ---------------------------------------------------------------------------

const isoTime = z.string().meta({ format: "date-time" });
const restActor = z.object({ id: z.string().nullable(), name: z.string(), via: z.enum(ACTION_VIAS).optional() });

export const restError = z.object({
  error: z.object({
    code: z.enum(["unauthorized", "forbidden", "insufficient_scope", "not_found", "invalid_request", "rate_limited", "conflict", "internal"]),
    message: z.string(),
    requestId: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

// The token itself, and who it acts as.
export const restMe = z.object({
  kind: z.enum(["person", "workspace"]),
  token: z.object({ id: z.string(), name: z.string(), scopes: z.array(z.enum(API_SCOPES)), expiresAt: isoTime.nullable() }),
  user: z.object({ id: z.string(), name: z.string(), username: z.string() }).nullable(),
  workspace: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export const restWorkspace = z.object({ id: z.string(), name: z.string(), slug: z.string(), role: z.enum(["OWNER", "ADMIN", "MEMBER"]).nullable() });

export const restMember = z.object({ id: z.string(), name: z.string(), username: z.string(), role: z.enum(["OWNER", "ADMIN", "MEMBER", "GUEST"]), joinedAt: isoTime });
export const restTeam = z.object({ id: z.string(), handle: z.string(), name: z.string(), description: z.string().nullable(), memberCount: z.number().int(), archived: z.boolean() });

export const restDecision = z.object({
  id: z.string(),
  number: z.number().int().nullable(),
  workspaceId: z.string(),
  question: z.string(),
  outcome: z.string().nullable(),
  rationale: z.string().nullable(),
  type: z.string(),
  status: z.enum(["PROPOSED", "DECIDED", "SUPERSEDED"]),
  owner: restActor.nullable(),
  team: z.object({ id: z.string(), handle: z.string() }).nullable(),
  createdBy: restActor,
  createdAt: isoTime,
  updatedAt: isoTime,
  decidedAt: isoTime.nullable(),
  authority: z.string().nullable(),
  url: z.string(),
});

const restDecisionRef = z.object({ id: z.string(), number: z.number().int().nullable(), question: z.string(), status: z.enum(["PROPOSED", "DECIDED", "SUPERSEDED"]), url: z.string() });

// GET /decisions/{id}: the whole record (FR-35). `source` names a page or a
// conversation only when the token may read it.
export const restDecisionDetail = restDecision.extend({
  alternatives: z.string().nullable(),
  followUp: z.string().nullable(),
  // The type's own fields, such as a Technical decision's "context".
  fields: z.record(z.string(), z.string()).nullable(),
  confidence: z.enum(["LOW", "MEDIUM", "HIGH"]).nullable(),
  reversibility: z.enum(["EASY", "COSTLY", "ONE_WAY"]).nullable(),
  revisitOn: z.string().nullable(),
  deliveredAt: isoTime.nullable(),
  // The owner and everyone asked to review, by name.
  deciders: z.array(restActor),
  reviews: z.array(z.object({ reviewer: restActor, state: z.enum(["PENDING", "APPROVED", "OBJECTED", "DISAGREE_COMMIT"]), note: z.string().nullable(), respondedAt: isoTime.nullable() })),
  dissent: z.array(z.object({ id: z.string(), author: restActor, body: z.string(), createdAt: isoTime, updatedAt: isoTime })),
  links: z.array(z.object({ type: z.enum(["DEPENDS_ON", "NEEDED_BY", "CONFLICTS_WITH", "RELATES_TO"]), decision: restDecisionRef })),
  replaces: restDecisionRef.nullable(),
  replacedBy: z.object({ decision: restDecisionRef, reason: z.string(), at: isoTime }).nullable(),
  source: z.object({ kind: z.enum(["discussion", "page", "conversation"]), title: z.string(), id: z.string().nullable(), url: z.string().nullable() }).nullable(),
});

export const restDiscussion = z.object({
  id: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  body: z.string(),
  author: restActor,
  replyCount: z.number().int(),
  createdAt: isoTime,
  updatedAt: isoTime,
  url: z.string(),
});

export const restReply = z.object({
  id: z.string(),
  discussionId: z.string(),
  parentId: z.string().nullable(),
  body: z.string(),
  author: restActor,
  createdAt: isoTime,
});

// GET /discussions/{id}: the discussion and a page of its replies, oldest first.
export const restDiscussionDetail = restDiscussion.extend({ replies: z.object({ data: z.array(restReply), nextCursor: z.string().nullable() }) });

export const restPage = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(["page", "database"]),
  title: z.string(),
  // The page above it, when the token may read that page too.
  parentId: z.string().nullable(),
  // The database a row belongs to.
  databaseId: z.string().nullable(),
  markdown: z.string().optional(),
  updatedAt: isoTime,
  url: z.string(),
});

export const restTask = z.object({
  id: z.string(),
  key: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  status: z.string(),
  priority: z.string(),
  assignee: restActor.nullable(),
  team: z.object({ id: z.string(), handle: z.string() }).nullable(),
  decisionId: z.string().nullable(),
  // A calendar day, "2027-03-31".
  dueOn: z.string().nullable(),
  createdAt: isoTime,
  updatedAt: isoTime,
  url: z.string(),
});

export const restTaskDetail = restTask.extend({
  // Markdown.
  description: z.string(),
  estimate: z.number().int().nullable(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdBy: restActor,
  completedAt: isoTime.nullable(),
});

export const restActivity = z.object({
  id: z.string(),
  kind: z.string(),
  actor: restActor,
  subject: z.object({ type: z.string(), id: z.string() }),
  summary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable(),
  createdAt: isoTime,
});

export const restAuditEntry = z.object({
  id: z.string(),
  source: z.enum(["activity", "admin"]),
  at: isoTime,
  actor: z.object({ id: z.string().nullable(), label: z.string(), role: z.string().nullable() }),
  via: z.object({ kind: z.enum(ACTION_VIAS), label: z.string().nullable() }),
  area: z.enum(AUDIT_LOG_AREA_KEYS),
  action: z.string(),
  target: z.object({ type: z.string(), id: z.string().nullable(), label: z.string().nullable() }),
});

export function restList<T extends z.ZodTypeAny>(item: T) {
  return z.object({ data: z.array(item), nextCursor: z.string().nullable() });
}

export const restListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

// The filters of each list, and the bodies of the writes (FR-35). A team
// filter takes the team's id or its handle.
const restTeamFilter = z.string().trim().toLowerCase().min(2).max(40);
const restInstant = z.string().datetime({ offset: true, message: "Use an ISO 8601 time like 2027-01-31T09:00:00Z." });

export const restDecisionsQuery = restListQuery.extend({
  status: z.enum(["PROPOSED", "DECIDED", "SUPERSEDED"]).optional(),
  team: restTeamFilter.optional(),
  updatedSince: restInstant.optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

export const restTasksQuery = restListQuery.extend({
  status: z.enum(["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"]).optional(),
  team: restTeamFilter.optional(),
  decision: id.optional(),
});

// The audit log's filters (FR-28). `people`, `actions` and `via` take several
// values separated by commas.
const commaList = <T extends z.ZodType<string, string>>(item: T, max: number) =>
  z.string().max(2000).transform((value) => value.split(",").map((part) => part.trim()).filter(Boolean)).pipe(z.array(item).max(max));
export const restAuditQuery = restListQuery.extend({
  people: commaList(id, 20).optional(),
  team: restTeamFilter.optional(),
  area: z.enum(AUDIT_LOG_AREA_KEYS).optional(),
  actions: commaList(z.string().regex(/^[A-Z_]{3,40}$/), 50).optional(),
  item: z.string().trim().min(1).max(200).optional(),
  via: commaList(z.enum(ACTION_VIAS), 6).optional(),
  from: restInstant.optional(),
  to: restInstant.optional(),
});

export const restCreateDiscussionBody = z.object({ title: z.string().trim().min(3).max(120), body: z.string().trim().min(1).max(5000) }).strict();
export const restCreateReplyBody = z.object({ body: z.string().trim().min(1).max(5000), parentId: id.optional() }).strict();
// A decision always comes from a discussion, as in the app; replyId promotes
// one of its replies.
export const restProposeDecisionBody = z.object({
  discussionId: id,
  replyId: id.optional(),
  question: z.string().trim().min(1).max(240),
  outcome: z.string().trim().min(1).max(5000).optional(),
  rationale: z.string().trim().min(1).max(5000).optional(),
  alternatives: z.string().trim().min(1).max(5000).optional(),
  followUp: z.string().trim().min(1).max(2000).optional(),
  type: decisionTypeSchema.optional(),
  fields: z.record(z.string(), z.string()).optional(),
  confidence: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  reversibility: z.enum(["EASY", "COSTLY", "ONE_WAY"]).optional(),
  ownerId: id.optional(),
  teamId: id.optional(),
}).strict();
