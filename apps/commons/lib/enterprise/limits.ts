// Every number in the H7 FRD, in one place (H7 TDD, Foundation). Shared by
// the services, validators' callers and the client's copy.

// Teams (FR-7 to FR-10).
export const TEAM_NAME_MAX = 60;
export const TEAM_HANDLE_MIN = 2;
export const TEAM_HANDLE_MAX = 30;
export const TEAM_HANDLE_PATTERN = /^[a-z0-9_-]{2,30}$/;
export const TEAM_DESCRIPTION_MAX = 280;
export const TEAMS_PER_WORKSPACE = 100;
export const MEMBERS_PER_TEAM = 500;
export const TEAM_MENTION_MAX_MEMBERS = 100;
// People who join a team join its channels within this time (FR-11).
export const TEAM_CHANNEL_SYNC_MS = 5_000;

// Permissions (FR-16).
export const GRANTS_PER_WORKSPACE = 50;
export const CAPABILITY_CACHE_SECONDS = 60;

// Guests (FR-21, FR-25, FR-26).
export const GUEST_GRANTS_PER_INVITE_MIN = 1;
export const GUEST_GRANTS_PER_INVITE_MAX = 50;
export const GUEST_EXPIRY_MAX_DAYS = 365;
export const GUEST_EXPIRY_PRESETS_DAYS = [30, 90] as const;
export const GUEST_INVITE_LIFETIME_DAYS = 7;
export const GUEST_EXPIRY_REMINDER_DAYS = 3;
export const GUESTS_PER_WORKSPACE = 500;

// Audit log (FR-27, FR-29, FR-30, FR-73).
export const AUDIT_PAGE_SIZE = 50;
export const AUDIT_DIRECT_EXPORT_MAX = 10_000;
export const AUDIT_BACKGROUND_EXPORT_MAX = 200_000;
export const AUDIT_RETENTION_DAYS = [365, 730] as const;
export const AUDIT_RETENTION_DEFAULT_DAYS = 365;

// API tokens (FR-32 to FR-34, FR-37, FR-38, FR-64).
export const TOKEN_NAME_MAX = 60;
export const TOKEN_EXPIRY_DAYS = [30, 90, 365] as const;
export const PERSONAL_TOKENS_PER_PERSON = 20;
export const WORKSPACE_TOKENS_PER_WORKSPACE = 20;
export const SCIM_TOKENS_PER_WORKSPACE = 3;
export const TOKEN_TOUCH_SECONDS = 60;
export const API_PAGE_DEFAULT = 50;
export const API_PAGE_MAX = 100;
export const API_IDEMPOTENCY_SECONDS = 24 * 60 * 60;
export const API_RATE = { perToken: 120, writesPerToken: 30, perWorkspace: 600, windowSeconds: 60 } as const;

// Webhooks (FR-41, FR-44 to FR-48).
export const WEBHOOK_URL_MAX = 2_000;
export const WEBHOOK_DESCRIPTION_MAX = 200;
export const ENDPOINTS_PER_WORKSPACE = 10;
// Attempt n waits RETRY_SCHEDULE_MS[n - 1] after the previous one: 6 attempts in about 18 hours.
export const WEBHOOK_RETRY_SCHEDULE_MS = [0, 60_000, 600_000, 3_600_000, 14_400_000, 43_200_000] as const;
export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_RESPONSE_MAX_BYTES = 64 * 1024;
export const WEBHOOK_RESPONSE_EXCERPT_CHARS = 512;
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;
export const WEBHOOK_FAILING_DISABLE_MS = 3 * 24 * 60 * 60 * 1000;
export const WEBHOOK_FAILURES_TO_DISABLE = 50;
export const WEBHOOK_SWEEP_PARALLEL = 20;
// The webhook step's share of one sweep run, so the steps after it always get theirs.
export const WEBHOOK_SWEEP_BUDGET_MS = 20_000;
export const WEBHOOK_DELIVERIES_PAGE = 25;
export const WEBHOOK_LOG_DAYS = 30;
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

// Imports (FR-49, FR-53, FR-55).
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024;
export const IMPORT_MAX_PAGES = 2_000;
export const IMPORT_MAX_ROWS = 20_000;
export const IMPORT_CSV_MAX_ROWS = 20_000;
export const IMPORT_CSV_MAX_COLUMNS = 50;
export const IMPORT_PAGE_MAX_BYTES = 1024 * 1024;
export const IMPORT_SELECT_MAX_VALUES = 30;
export const IMPORT_BATCH_MAX_ITEMS = 50;
export const IMPORT_BATCH_MAX_BYTES = 900 * 1024;
export const IMPORT_RESUME_HOURS = 24;
export const IMPORT_UNDO_DAYS = 7;
export const IMPORT_ITEMS_KEEP_DAYS = 8;

// Single sign-on and SCIM (FR-56, FR-59, FR-65, FR-66, FR-69; NFR-10).
export const DOMAINS_PER_WORKSPACE = 10;
export const DOMAIN_CHECK_DAYS = 7;
export const DOMAIN_CHECK_INTERVAL_MS = 10 * 60 * 1000;
export const DNS_TIMEOUT_MS = 3_000;
export const SSO_FLOW_SECONDS = 10 * 60;
export const OIDC_TIMEOUT_MS = 5_000;
export const OIDC_DISCOVERY_MAX_BYTES = 256 * 1024;
export const OIDC_CONFIG_CACHE_MS = 10 * 60 * 1000;
export const SCIM_PAGE_SIZE = 100;
export const SCIM_REQUESTS_PER_MINUTE = 300;

// Data retention and export (FR-70 to FR-74).
export const MESSAGE_RETENTION_DAYS = [30, 90, 365, 730] as const;
export const RETENTION_NOTICE_DAYS = 7;
export const RETENTION_BATCH = 500;
export const EXPORTS_PER_DAY = 3;
export const EXPORT_LIFETIME_DAYS = 7;
export const EXPORT_LINK_SECONDS = 15 * 60;
export const EXPORT_PAGE_SIZE = 500;
// A build that ran out of time or failed is tried again this many times in all.
export const EXPORT_ATTEMPTS = 3;
// Longer than one sweep call can run, so a build cut off mid-way is picked up again.
export const EXPORT_LEASE_MS = 2 * 60 * 1000;
// Builds start only with this much of the sweep's time left.
export const EXPORT_MIN_BUILD_MS = 10_000;

// Pruning by the enterprise sweep (FR-6).
export const WEBHOOK_PRUNE_DAYS = 30;
export const EXPORT_ROWS_KEEP_DAYS = 30;
export const SWEEP_BUDGET_MS = 45_000;

// Per-person budgets per minute (NFR-9), keyed by route.
export const RATES = {
  read: 120,
  teamChange: 30,
  mentionSearch: 120,
  policy: 20,
  guestInvite: 20,
  guestGrant: 60,
  auditList: 60,
  auditExport: 5,
  tokenCreate: 10,
  tokenChange: 20,
  endpointChange: 20,
  testAndRedeliver: 20,
  importBatch: 120,
  importChange: 20,
  domainCheck: 10,
  ssoStart: 10,
  ssoSettings: 10,
  twoStepRule: 10,
  data: 5,
} as const;
