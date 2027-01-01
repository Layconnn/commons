// The thirteen capabilities (H7 FRD, Capabilities; TDD, Foundation). Shared
// by the server (server/enterprise/capabilities.ts), the permissions pages
// and the client's show and hide logic (hooks/useCapabilities.ts). With no
// policy rows every capability keeps its default lowest role, which equals
// the permission matrix before H7 (FR-14).

export const CAPABILITY_KEYS = [
  "CREATE_DISCUSSION",
  "PROPOSE_DECISION",
  "FINALIZE_DECISION",
  "CREATE_CHANNEL",
  "CREATE_PAGE",
  "INVITE_MEMBERS",
  "INVITE_GUESTS",
  "MANAGE_TEAMS",
  "USE_API",
  "VIEW_AUDIT_LOG",
  "MANAGE_INTEGRATIONS",
  "IMPORT_DATA",
  "EXPORT_WORKSPACE",
] as const;

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];

// A capability's lowest role. NOBODY is allowed only for USE_API; owners
// hold every capability whatever its lowest role.
export type CapabilityLowest = "MEMBER" | "ADMIN" | "OWNER" | "NOBODY";

// A lowest role in words: the policy's select, its copy and the audit log.
export const LOWEST_LABELS: Readonly<Record<CapabilityLowest, string>> = {
  MEMBER: "Members",
  ADMIN: "Admins",
  OWNER: "Owner only",
  NOBODY: "Nobody",
};

// The full workspace roles (guests hold no capability).
export type CapabilityHolderRole = "OWNER" | "ADMIN" | "MEMBER";

// Who a capability can be granted to beyond their role (FR-16).
export type CapabilityGrantable = "teams+people" | "people" | "none";

// How a person was allowed: by role, by a grant to them, or through a team (FR-18).
export type Authority = `role:${CapabilityHolderRole}` | "grant:person" | `grant:team:${string}`;

export type CapabilityDefinition = {
  key: CapabilityKey;
  label: string;
  description: string;
  defaultLowest: CapabilityLowest;
  allowedLowest: readonly CapabilityLowest[];
  grants: CapabilityGrantable;
  // FINALIZE_DECISION team grants may be limited to the team's own decisions.
  teamScope?: true;
};

export const CAPABILITIES: readonly CapabilityDefinition[] = [
  { key: "CREATE_DISCUSSION", label: "Start discussions", description: "Start discussions.", defaultLowest: "MEMBER", allowedLowest: ["MEMBER", "ADMIN"], grants: "teams+people" },
  { key: "PROPOSE_DECISION", label: "Propose decisions", description: "Propose decisions, including from a reply, a message or a page.", defaultLowest: "MEMBER", allowedLowest: ["MEMBER", "ADMIN"], grants: "teams+people" },
  { key: "FINALIZE_DECISION", label: "Finalize decisions", description: "Finalize and replace decisions.", defaultLowest: "ADMIN", allowedLowest: ["MEMBER", "ADMIN", "OWNER"], grants: "teams+people", teamScope: true },
  { key: "CREATE_CHANNEL", label: "Create channels", description: "Create channels (the workspace's \"who may create channels\" setting).", defaultLowest: "MEMBER", allowedLowest: ["MEMBER", "ADMIN"], grants: "none" },
  { key: "CREATE_PAGE", label: "Create pages", description: "Create pages and databases.", defaultLowest: "MEMBER", allowedLowest: ["MEMBER", "ADMIN"], grants: "teams+people" },
  { key: "INVITE_MEMBERS", label: "Invite members", description: "Add members and manage invite links.", defaultLowest: "ADMIN", allowedLowest: ["MEMBER", "ADMIN"], grants: "teams+people" },
  { key: "INVITE_GUESTS", label: "Invite guests", description: "Invite guests and change their access.", defaultLowest: "ADMIN", allowedLowest: ["MEMBER", "ADMIN"], grants: "teams+people" },
  { key: "MANAGE_TEAMS", label: "Manage teams", description: "Create, edit and archive any team.", defaultLowest: "ADMIN", allowedLowest: ["MEMBER", "ADMIN"], grants: "people" },
  { key: "USE_API", label: "Use the API", description: "Create personal API tokens for this workspace.", defaultLowest: "MEMBER", allowedLowest: ["MEMBER", "ADMIN", "NOBODY"], grants: "teams+people" },
  { key: "VIEW_AUDIT_LOG", label: "View the audit log", description: "See and export the audit log.", defaultLowest: "ADMIN", allowedLowest: ["ADMIN", "OWNER"], grants: "people" },
  { key: "MANAGE_INTEGRATIONS", label: "Manage integrations", description: "Workspace tokens, webhooks and the GitHub connection.", defaultLowest: "ADMIN", allowedLowest: ["ADMIN", "OWNER"], grants: "people" },
  { key: "IMPORT_DATA", label: "Import data", description: "Run and undo imports.", defaultLowest: "ADMIN", allowedLowest: ["MEMBER", "ADMIN", "OWNER"], grants: "people" },
  { key: "EXPORT_WORKSPACE", label: "Export the workspace", description: "Export the whole workspace.", defaultLowest: "OWNER", allowedLowest: ["ADMIN", "OWNER"], grants: "none" },
];

export const CAPABILITY_BY_KEY: Readonly<Record<CapabilityKey, CapabilityDefinition>> = Object.fromEntries(
  CAPABILITIES.map((capability) => [capability.key, capability]),
) as Record<CapabilityKey, CapabilityDefinition>;

export const DEFAULT_LOWEST: Readonly<Record<CapabilityKey, CapabilityLowest>> = Object.fromEntries(
  CAPABILITIES.map((capability) => [capability.key, capability.defaultLowest]),
) as Record<CapabilityKey, CapabilityLowest>;

const RANK: Record<CapabilityHolderRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

// Whether a role holds a capability whose lowest role is `lowest` (FR-14).
export function roleHolds(role: CapabilityHolderRole, lowest: CapabilityLowest): boolean {
  if (role === "OWNER") return true;
  if (lowest === "NOBODY") return false;
  return RANK[role] >= RANK[lowest];
}

export function isCapabilityKey(value: string): value is CapabilityKey {
  return (CAPABILITY_KEYS as readonly string[]).includes(value);
}

// Precedence when several authorities apply: a role wins over a person
// grant, and a person grant over a team grant (FR-18).
export function authorityRank(authority: Authority): number {
  if (authority.startsWith("role:")) return 0;
  if (authority === "grant:person") return 1;
  return 2;
}

export function sortAuthorities(authorities: readonly Authority[]): Authority[] {
  return [...authorities].sort((a, b) => authorityRank(a) - authorityRank(b));
}

// Organization settings pages (FR-1, F1): which capability (or the owner
// rule) shows each entry. Teams is open to every full member (FR-13).
// built: whether the page exists yet. Row 1 ships the shells; each row sets
// its own line to true, and until then production shows no entry for it.
export type OrganizationPage = "teams" | "permissions" | "guests" | "audit" | "api" | "webhooks" | "imports" | "sso" | "two-step" | "scim" | "data";

export const ORGANIZATION_PAGES: ReadonlyArray<{ key: OrganizationPage; label: string; rule: CapabilityKey | "member" | "owner" | "owner-or-export"; built: boolean }> = [
  { key: "teams", label: "Teams", rule: "member", built: false },
  { key: "permissions", label: "Permissions", rule: "member", built: true },
  { key: "guests", label: "Guests", rule: "INVITE_GUESTS", built: true },
  { key: "audit", label: "Audit log", rule: "VIEW_AUDIT_LOG", built: true },
  { key: "api", label: "API", rule: "MANAGE_INTEGRATIONS", built: true },
  { key: "webhooks", label: "Webhooks", rule: "MANAGE_INTEGRATIONS", built: true },
  { key: "imports", label: "Imports", rule: "IMPORT_DATA", built: true },
  { key: "sso", label: "Domains and SSO", rule: "owner", built: true },
  { key: "two-step", label: "Two-step", rule: "owner", built: true },
  { key: "scim", label: "SCIM", rule: "owner", built: true },
  { key: "data", label: "Data", rule: "owner-or-export", built: true },
];
