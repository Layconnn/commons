import { DATABASE_LIMITS } from "@repo/validators/database";
import { PAGE_EDITORS_MAX, PAGE_TITLE_MAX } from "@repo/validators/page";
import { WORKSPACE_TEMPLATES_MAX } from "@repo/validators/page-template";

// Knowledge limits and rates in one place (knowledge TDD, "Shared modules";
// FRD FR-21, NFR-10, NFR-12). Input lengths live in @repo/validators; these
// are the counts, sizes and timings the services, the editor and the sync
// transports share. The Ably budget levers are the RELAY_* and AWARENESS_*
// rates (docs/how-to-do-devops.md).

export const MAX_TITLE = PAGE_TITLE_MAX;
// A page's text and encoded Yjs state (FR-21).
export const MAX_TEXT = 200_000;
export const MAX_STATE = 2 * 1024 * 1024;
// One pushed update.
export const MAX_UPDATE = 1024 * 1024;
export const MAX_DEPTH = 10;
export const MAX_PAGES = 5_000;
export const MAX_TEMPLATES = WORKSPACE_TEMPLATES_MAX;
export const MAX_EDITORS = PAGE_EDITORS_MAX;
export const MAX_ROWS = DATABASE_LIMITS.rows;
export const MAX_PROPERTIES = DATABASE_LIMITS.properties;
export const MAX_VIEWS = DATABASE_LIMITS.views;
export const MAX_OPTIONS = DATABASE_LIMITS.options;

// Edits are batched and pushed this often while others are present, and
// while alone (FR-20, NFR-10).
export const RELAY_MS_SHARED = 400;
export const RELAY_MS_SOLO = 2_000;
// Cursor messages at most once a second, plus a heartbeat (NFR-10); states
// expire after AWARENESS_TIMEOUT_MS without one.
export const AWARENESS_MS = 1_000;
export const AWARENESS_HEARTBEAT_MS = 15_000;
export const AWARENESS_TIMEOUT_MS = 30_000;
// The polling fallback pulls this often while the page is visible (FR-58).
export const POLL_MS = 4_000;
// Derive at most this often per page after pushes (TDD, Derive).
export const DERIVE_MIN_MS = 3_000;
// Automatic versions (FR-39): after this long with changes, and when the
// editing session ends (no change for SESSION_IDLE_MS).
export const AUTO_VERSION_MS = 10 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 1000;
// The sweep derives pages whose last edit is older than this and still underived.
export const SWEEP_DERIVE_AFTER_MS = 30_000;
// Compaction (NFR-12): the log folds into the snapshot at this many updates or bytes.
export const COMPACT_UPDATES = 100;
export const COMPACT_BYTES = 256 * 1024;
// Relayed updates over this size stay on the server; clients pull them.
export const RELAY_INLINE_MAX = 60 * 1024;
// Doc channels open in one tab at once (TDD, Live updates).
export const MAX_DOC_CHANNELS = 3;
// Trash is purged after this many days (FR-9).
export const TRASH_DAYS = 30;
// Snippets in backlinks and references (FR-27).
export const SNIPPET_MAX = 140;
export const TASK_TEXT_MAX = 500;
