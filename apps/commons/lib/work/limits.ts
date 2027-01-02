import { GITHUB_LINKS_MAX } from "@repo/validators/github";
import { PROJECT_DECISIONS_MAX, PROJECTS_MAX } from "@repo/validators/project";
import { ADR_MAX_FILES } from "@repo/validators/adr";
import { RULE_ACTIONS_MAX, RULE_CONDITIONS_MAX, RULES_MAX } from "@repo/validators/automation";
import { TASK_BOARD_MAX, TASK_BULK_MAX, TASK_COMMENT_MAX, TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from "@repo/validators/task";

// Every limit of the work features (work TDD, Shared modules; FRD NFR-9,
// NFR-10). Input limits come from @repo/validators so the server and the
// forms agree; the rest live here.

export const MAX_TITLE = TASK_TITLE_MAX;
export const MAX_DESCRIPTION = TASK_DESCRIPTION_MAX;
export const MAX_COMMENT = TASK_COMMENT_MAX;
export const MAX_PROJECTS = PROJECTS_MAX;
export const MAX_PROJECT_DECISIONS = PROJECT_DECISIONS_MAX;
export const MAX_BOARD = TASK_BOARD_MAX;
export const MAX_BULK = TASK_BULK_MAX;
export const MAX_LINKS_PER_ITEM = GITHUB_LINKS_MAX;
// Keys and decision links read from one pull request, issue or commit (FR-51).
export const MAX_KEYS_PER_ITEM = 20;
export const MAX_RULES = RULES_MAX;
export const MAX_CONDITIONS = RULE_CONDITIONS_MAX;
export const MAX_ACTIONS = RULE_ACTIONS_MAX;
// Changes a rule run makes carry depth + 1; events at this depth trigger nothing (FR-67).
export const MAX_DEPTH = 3;
// Rule actions per workspace per rolling hour (FR-67). 0 pauses every rule.
export const HOURLY_ACTIONS = 300;
// Failures in a row that turn a rule off (FR-67).
export const FAILURE_STREAK_OFF = 5;
export const RUN_RETENTION_DAYS = 30;
export const EVENT_RETENTION_DAYS = 30;
export const DELIVERY_RETENTION_DAYS = 7;
// Webhook bodies over this are refused (FR-50, NFR-2).
export const WEBHOOK_MAX_BYTES = 5 * 1024 * 1024;
// A pull request's "Why is this here?" comment changes at most once a minute (FR-59).
export const WHY_COMMENT_MIN_MS = 60_000;
export const ADR_FILES_MAX = ADR_MAX_FILES;
// TASK_DUE goes out after this hour on the due day, in the assignee's zone (FR-11).
export const DUE_HOUR = 8;
// "Decided, no plan" counts decisions decided more than this many days ago (FR-24).
export const DECIDED_NO_PLAN_DAYS = 7;

// The work-event outbox (server/work/events.ts).
export const WORK_EVENT_BATCH = 20;
export const WORK_EVENT_MAX_ATTEMPTS = 5;
// The sweep takes events no request processed after this long.
export const WORK_EVENT_STALE_MS = 30_000;

// Rate limits per member per minute (NFR-9).
export const RATES = {
  taskCreate: 60,
  taskUpdate: 240,
  taskMove: 240,
  taskBulk: 20,
  taskDelete: 30,
  taskRead: 240,
  comment: 60,
  followUpCreate: 20,
  convertActionItems: 20,
  projectCreate: 20,
  projectUpdate: 60,
  cycleSettings: 10,
  githubConnect: 10,
  linkChange: 60,
  linkRefresh: 20,
  whyLookup: 60,
  ruleChange: 30,
  adrDownload: 30,
  adrZip: 5,
  adrPublish: 2,
} as const;
