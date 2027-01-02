// Audit log labels (H7 TDD, Foundation; FRD FR-3, FR-4, FR-27, FR-28, Admin
// events). Admin actions belong to one admin area (AUDIT_AREA, used by the
// writer); every activity kind belongs to one of the audit log's filter areas
// (ACTIVITY_AREA, used by the audit log's union query). Activity sentences
// come from RecentActivity's describeActivity; admin sentences from here.

export const AUDIT_ACTIONS = [
  "POLICY_CHANGED", "CAPABILITY_GRANTED", "CAPABILITY_REVOKED", "INVITE_CREATED", "INVITE_REVOKED",
  "GUEST_INVITED", "GUEST_GRANT_ADDED", "GUEST_GRANT_REMOVED", "GUEST_EXTENDED", "GUEST_PROMOTED", "GUEST_REMOVED",
  "API_TOKEN_CREATED", "API_TOKEN_REVOKED", "WEBHOOK_CREATED", "WEBHOOK_UPDATED", "WEBHOOK_DELETED", "WEBHOOK_SECRET_ROTATED", "WEBHOOK_DISABLED",
  "IMPORT_STARTED", "IMPORT_UNDONE",
  "DOMAIN_ADDED", "DOMAIN_VERIFIED", "DOMAIN_REMOVED", "SSO_CONFIGURED", "SSO_TESTED", "SSO_ENABLED", "SSO_DISABLED", "SSO_ENFORCED", "TWO_STEP_REQUIRED", "TWO_STEP_NOT_REQUIRED",
  "SSO_SIGN_IN", "SSO_SIGN_IN_FAILED", "SCIM_TOKEN_CREATED", "SCIM_TOKEN_REVOKED",
  "SCIM_USER_CREATED", "SCIM_USER_UPDATED", "SCIM_USER_DEACTIVATED", "SCIM_USER_REACTIVATED",
  "RETENTION_CHANGED", "RETENTION_RUN", "WORKSPACE_EXPORTED", "AUDIT_EXPORTED",
] as const;

export type AuditActionKey = (typeof AUDIT_ACTIONS)[number];
export type AuditAreaKey = "ACCESS" | "INTEGRATIONS" | "SECURITY" | "DATA";

// FRD, Admin events: each action's area.
export const AUDIT_AREA: Readonly<Record<AuditActionKey, AuditAreaKey>> = {
  POLICY_CHANGED: "ACCESS", CAPABILITY_GRANTED: "ACCESS", CAPABILITY_REVOKED: "ACCESS", INVITE_CREATED: "ACCESS", INVITE_REVOKED: "ACCESS",
  GUEST_INVITED: "ACCESS", GUEST_GRANT_ADDED: "ACCESS", GUEST_GRANT_REMOVED: "ACCESS", GUEST_EXTENDED: "ACCESS", GUEST_PROMOTED: "ACCESS", GUEST_REMOVED: "ACCESS",
  API_TOKEN_CREATED: "INTEGRATIONS", API_TOKEN_REVOKED: "INTEGRATIONS", WEBHOOK_CREATED: "INTEGRATIONS", WEBHOOK_UPDATED: "INTEGRATIONS",
  WEBHOOK_DELETED: "INTEGRATIONS", WEBHOOK_SECRET_ROTATED: "INTEGRATIONS", WEBHOOK_DISABLED: "INTEGRATIONS", IMPORT_STARTED: "INTEGRATIONS", IMPORT_UNDONE: "INTEGRATIONS",
  DOMAIN_ADDED: "SECURITY", DOMAIN_VERIFIED: "SECURITY", DOMAIN_REMOVED: "SECURITY", SSO_CONFIGURED: "SECURITY", SSO_TESTED: "SECURITY", SSO_ENABLED: "SECURITY",
  SSO_DISABLED: "SECURITY", SSO_ENFORCED: "SECURITY", TWO_STEP_REQUIRED: "SECURITY", TWO_STEP_NOT_REQUIRED: "SECURITY", SSO_SIGN_IN: "SECURITY", SSO_SIGN_IN_FAILED: "SECURITY", SCIM_TOKEN_CREATED: "SECURITY", SCIM_TOKEN_REVOKED: "SECURITY",
  SCIM_USER_CREATED: "SECURITY", SCIM_USER_UPDATED: "SECURITY", SCIM_USER_DEACTIVATED: "SECURITY", SCIM_USER_REACTIVATED: "SECURITY",
  RETENTION_CHANGED: "DATA", RETENTION_RUN: "DATA", WORKSPACE_EXPORTED: "DATA", AUDIT_EXPORTED: "DATA",
};

// The audit log's filter areas (F5.2). Admin areas map onto them one to one
// (ACCESS is part of "members").
export type AuditLogArea = "members" | "decisions" | "conversations" | "knowledge" | "work" | "integrations" | "security" | "data";

export const AUDIT_LOG_AREAS: ReadonlyArray<{ key: AuditLogArea; label: string }> = [
  { key: "members", label: "Members and access" },
  { key: "decisions", label: "Decisions" },
  { key: "conversations", label: "Conversations" },
  { key: "knowledge", label: "Knowledge" },
  { key: "work", label: "Work" },
  { key: "integrations", label: "Integrations" },
  { key: "security", label: "Sign-in and security" },
  { key: "data", label: "Data" },
];

export const ADMIN_AREA_TO_LOG_AREA: Readonly<Record<AuditAreaKey, AuditLogArea>> = {
  ACCESS: "members", INTEGRATIONS: "integrations", SECURITY: "security", DATA: "data",
};

// Every activity kind's audit log area (complete in row 1; a new kind must be added here).
export const ACTIVITY_AREA: Readonly<Record<string, AuditLogArea>> = {
  WORKSPACE_CREATED: "members", WORKSPACE_UPDATED: "members", MEMBER_ADDED: "members", MEMBER_ROLE_CHANGED: "members",
  MEMBER_REMOVED: "members", OWNERSHIP_TRANSFERRED: "members", AI_ENABLED: "members", AI_DISABLED: "members",
  TEAM_CREATED: "members", TEAM_UPDATED: "members", TEAM_ARCHIVED: "members", TEAM_RESTORED: "members", TEAM_MEMBERS_CHANGED: "members",
  DISCUSSION_CREATED: "conversations", DISCUSSION_UPDATED: "conversations", DISCUSSION_DELETED: "conversations",
  COMMENT_CREATED: "conversations", COMMENT_UPDATED: "conversations", COMMENT_DELETED: "conversations",
  COMMENT_PINNED: "conversations", COMMENT_UNPINNED: "conversations",
  QUESTION_ASKED: "conversations", QUESTION_ANSWERED: "conversations", QUESTION_REOPENED: "conversations",
  CHANNEL_CREATED: "conversations", CHANNEL_UPDATED: "conversations", CHANNEL_ARCHIVED: "conversations", CHANNEL_UNARCHIVED: "conversations",
  POLL_CREATED: "conversations", POLL_CLOSED: "conversations",
  DECISION_PROPOSED: "decisions", DECISION_EDITED: "decisions", DECISION_FINALIZED: "decisions", DECISION_SUPERSEDED: "decisions",
  DECISION_DELETED: "decisions", DECISION_REVIEW_REQUESTED: "decisions", DECISION_REVIEW_RESPONDED: "decisions",
  DECISION_REVIEW_WITHDRAWN: "decisions", DECISION_REVIEWS_RESET: "decisions", DECISION_REVIEW_RULE_CHANGED: "decisions",
  DECISION_PROMOTED_FROM_COMMENT: "decisions", DECISION_DISSENT_RECORDED: "decisions", DECISION_DISSENT_EDITED: "decisions",
  DECISION_DISSENT_WITHDRAWN: "decisions", DECISION_LINKED: "decisions", DECISION_UNLINKED: "decisions", DECISION_REVISITED: "decisions",
  DECISION_OUTCOME_REVIEWED: "decisions", DECISION_DETAILS_CHANGED: "decisions", DECISION_PROMOTED_FROM_MESSAGE: "decisions",
  POLL_CONVERTED: "decisions", DECISION_PROPOSED_FROM_PAGE: "decisions", DECISION_DELIVERED: "decisions",
  DECISION_REOPENED: "decisions", DECISION_KEPT: "decisions",
  PAGE_CREATED: "knowledge", PAGE_ARCHIVED: "knowledge", PAGE_RESTORED: "knowledge", PAGE_VERIFIED: "knowledge",
  PAGE_VERSION_NAMED: "knowledge", DATABASE_CREATED: "knowledge", IMPORT_COMPLETED: "knowledge", IMPORT_UNDONE: "knowledge",
  TASK_CREATED: "work", TASK_COMPLETED: "work", TASK_DELETED: "work", PROJECT_CREATED: "work", PROJECT_UPDATED: "work",
  CYCLE_STARTED: "work", CYCLE_COMPLETED: "work", AUTOMATION_CREATED: "work", AUTOMATION_DISABLED: "work",
  GITHUB_CONNECTED: "integrations", GITHUB_DISCONNECTED: "integrations",
};

// How an action was made (FR-3, F5.1): "App", "API · ci-bot", "SCIM", "Import · Notion", "Automation", "System".
export type ViaKind = "APP" | "API" | "SCIM" | "IMPORT" | "AUTOMATION" | "SYSTEM";
const VIA_NAMES: Readonly<Record<ViaKind, string>> = { APP: "App", API: "API", SCIM: "SCIM", IMPORT: "Import", AUTOMATION: "Automation", SYSTEM: "System" };

export function viaLabel(via: ViaKind | null | undefined, label?: string | null): string {
  const name = VIA_NAMES[via ?? "APP"];
  return label && via && via !== "APP" ? `${name} · ${label}` : name;
}

// The activity feed's suffix: "via API · ci-bot", nothing for the app (FR-3).
export function viaSuffix(via: ViaKind | null | undefined, label?: string | null): string | null {
  if (!via || via === "APP") return null;
  // A SCIM token's name stays out of the members' feed (FR-78).
  return `via ${viaLabel(via, via === "SCIM" ? null : label)}`;
}

type Details = Record<string, unknown> | null | undefined;
const text = (details: Details, key: string, fallback: string) => {
  const value = details?.[key];
  return typeof value === "string" && value.trim() ? value : fallback;
};

// One sentence per admin action, after the actor's name ("Ada granted ...").
export function auditSentence(action: AuditActionKey, target: { label?: string | null }, details?: Details): string {
  const item = target.label?.trim() || "an item";
  switch (action) {
    case "POLICY_CHANGED": return `changed who can ${text(details, "capabilityLabel", item).toLowerCase()} from ${text(details, "from", "the default").toLowerCase()} to ${text(details, "to", "a new role").toLowerCase()}`;
    case "CAPABILITY_GRANTED": return `granted ${text(details, "capabilityLabel", "a capability")} to ${item}${details?.scope === "TEAM_OWN" ? " (own decisions)" : ""}`;
    case "CAPABILITY_REVOKED": return `removed ${text(details, "capabilityLabel", "a capability")} from ${item}`;
    case "INVITE_CREATED": return `created the invite link ${item}`;
    case "INVITE_REVOKED": return `revoked the invite link ${item}`;
    case "GUEST_INVITED": return `invited ${item} as a guest`;
    case "GUEST_GRANT_ADDED": return `shared ${text(details, "itemLabel", "an item")} with the guest ${item}`;
    case "GUEST_GRANT_REMOVED": return `unshared ${text(details, "itemLabel", "an item")} with the guest ${item}`;
    case "GUEST_EXTENDED": return `changed the end date of the guest ${item}`;
    case "GUEST_PROMOTED": return `made the guest ${item} a member`;
    case "GUEST_REMOVED": return `removed the guest ${item}`;
    case "API_TOKEN_CREATED": return `created the API token ${item}`;
    case "API_TOKEN_REVOKED": return `revoked the API token ${item}`;
    case "WEBHOOK_CREATED": return `added the webhook endpoint ${item}`;
    case "WEBHOOK_UPDATED": return `changed the webhook endpoint ${item}`;
    case "WEBHOOK_DELETED": return `deleted the webhook endpoint ${item}`;
    case "WEBHOOK_SECRET_ROTATED": return `rotated the signing secret of ${item}`;
    case "WEBHOOK_DISABLED": return `turned off the webhook endpoint ${item}`;
    case "IMPORT_STARTED": return `started importing ${item}`;
    case "IMPORT_UNDONE": return `undid the import ${item}`;
    case "DOMAIN_ADDED": return `added the domain ${item}`;
    case "DOMAIN_VERIFIED": return `verified the domain ${item}`;
    case "DOMAIN_REMOVED": return `removed the domain ${item}`;
    case "SSO_CONFIGURED": return "saved the single sign-on connection";
    case "SSO_TESTED": return "tested single sign-on";
    case "SSO_ENABLED": return "turned on single sign-on";
    case "SSO_DISABLED": return "turned off single sign-on";
    case "TWO_STEP_REQUIRED": return "required two-step sign-in for everyone";
    case "TWO_STEP_NOT_REQUIRED": return "stopped requiring two-step sign-in";
    case "SSO_ENFORCED": return `required single sign-on${details?.required === false ? " no longer" : ""}`;
    case "SSO_SIGN_IN": return "signed in with single sign-on";
    case "SSO_SIGN_IN_FAILED": return `failed to sign in with single sign-on (${text(details, "reason", "unknown reason")})`;
    case "SCIM_TOKEN_CREATED": return `created the SCIM token ${item}`;
    case "SCIM_TOKEN_REVOKED": return `revoked the SCIM token ${item}`;
    case "SCIM_USER_CREATED": return `provisioned ${item}`;
    case "SCIM_USER_UPDATED": return `updated ${item}`;
    case "SCIM_USER_DEACTIVATED": return `deactivated ${item}`;
    case "SCIM_USER_REACTIVATED": return `reactivated ${item}`;
    case "RETENTION_CHANGED": return `changed ${details?.kind === "audit" ? "audit event" : "message"} retention to ${text(details, "label", "a new period")}`;
    case "RETENTION_RUN": return "ran message retention";
    case "WORKSPACE_EXPORTED": return "exported the workspace";
    case "AUDIT_EXPORTED": return "exported the audit log";
  }
}
