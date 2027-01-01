import type { AiFeature } from "@repo/validators/intelligence";

// Every number H6 depends on (TDD, AI core; FRD FR-5, FR-6, FR-10, FR-16,
// FR-17, FR-21, NFR-9, NFR-10). Shared by the server and the UI, so the
// copy ("You've used today's 40 AI requests") never drifts from the limit.

// Quotas (FR-5). Daily limits reset at 00:00 in the member's time zone
// (members) or UTC (workspaces and the app).
export const USER_PER_MINUTE = 6;
export const USER_PER_DAY = 40;
export const WORKSPACE_PER_DAY = 200;
export const APP_PER_MINUTE = 12;
// The one app-wide constant; AI_DAILY_CAP overrides it (TDD, Rollout).
export const APP_PER_DAY_DEFAULT = 500;

// Busy pause after a 429 or "resource exhausted" (FR-6).
export const BUSY_DEFAULT_MS = 60_000;
export const BUSY_MAX_MS = 600_000;

// One bounded call (FR-10).
export const TIMEOUT_MS = 20_000;
export const CHECK_TIMEOUT_MS = 8_000;
export const TEMPERATURE = 0.2;
export const MAX_SOURCES = 20;

// NFR-10: source characters and output tokens per feature.
export const SOURCE_CHARS: Record<AiFeature, number> = { ASK: 36_000, CATCH_UP: 36_000, DRAFT: 30_000, CHECK: 16_000, DIGEST: 30_000 };
export const OUTPUT_TOKENS: Record<AiFeature, number> = { ASK: 800, CATCH_UP: 900, DRAFT: 1_200, CHECK: 600, DIGEST: 500 };

// Decision cards (FR-15).
export const CARD_REASON_CHARS = 1_200;
export const CARD_DISSENTS = 3;
export const CARD_DISSENT_CHARS = 300;
// Scope content (FR-26) and excerpts.
export const SCOPE_PAGE_CHARS = 20_000;
export const EXCERPT_CHARS = 600;

// Visits and Catch me up (FR-17, FR-18, FR-21).
export const VISIT_GAP_MS = 2 * 60 * 60 * 1000;
export const VISIT_WRITE_MS = 5 * 60 * 1000;
export const VISIT_FALLBACK_DAYS = 7;
export const CATCH_UP_MAX_DAYS = 14;
export const BRIEF_MIN_CHANGES = 3;
export const BRIEF_MAX_CHANGES = 60;
export const CHANGES_MAX = 200;
export const CHANNEL_EXCERPTS = 20;

// Cache lifetimes (FR-16). Checks live as long as the versions they name.
export const CACHE_TTL_MS: Record<AiFeature, number> = {
  ASK: 15 * 60 * 1000,
  CATCH_UP: 6 * 60 * 60 * 1000,
  DRAFT: 15 * 60 * 1000,
  CHECK: 24 * 60 * 60 * 1000,
  DIGEST: 48 * 60 * 60 * 1000,
};
export const USAGE_RETENTION_DAYS = 90;
export const DRAFT_TOKEN_TTL_MS = 60 * 60 * 1000;
// A check dialog's verdicts can be applied for this long (row 6).
export const CHECK_CHOICE_TTL_MS = 15 * 60 * 1000;

// NFR-9: shared limiter budgets per member per minute, on top of the quotas.
export const RATES = {
  state: 120,
  touch: 30,
  ask: 6,
  brief: 6,
  draft: 6,
  check: 10,
  similar: 120,
  changes: 60,
  markCaughtUp: 20,
  feedback: 30,
  settings: 10,
  read: 120,
} as const;
