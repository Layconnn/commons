import { CHANNEL_ADD_MAX, GROUP_OTHERS_MAX } from "@repo/validators/conversation";
import { MESSAGE_MAX } from "@repo/validators/message";
import { PUSH_DEVICES_MAX as PUSH_DEVICES_LIMIT } from "@repo/validators/push";

// Real time limits in one place (real time TDD, "Shared server modules").
// Input lengths live in @repo/validators; these are the counts the services
// and screens share.

export const MAX_MESSAGE = MESSAGE_MAX;
// People in a group message, you included (FR-12).
export const GROUP_MAX = GROUP_OTHERS_MAX + 1;
// Typing shows in direct and group messages and channels up to this size (FR-33).
export const TYPING_MAX_PARTICIPANTS = 50;
// The Ably budget guard (NFR-10): false stops every typing notice.
export const TYPING_ENABLED = true;
// A typing notice per person per conversation at most this often (NFR-10).
export const TYPING_THROTTLE_SECONDS = 3;
// The typing line clears this long after the last keystroke (F9).
export const TYPING_VISIBLE_MS = 6_000;
// @channel and @here for anyone up to this many participants (FR-23).
export const BROADCAST_MAX = 50;
export const CHANNEL_ADD_LIMIT = CHANNEL_ADD_MAX;
export const PENDING_SCHEDULED_MAX = 100;
export const PENDING_REMINDERS_MAX = 200;
export const PUSH_DEVICES_MAX = PUSH_DEVICES_LIMIT;
// Unread counts stop at 100 and show as "99+" (FR-24).
export const UNREAD_CAP = 100;
// Consecutive messages within 5 minutes share one header (F5).
export const GROUPING_WINDOW_MS = 5 * 60 * 1000;
// Active means used in the last 10 minutes while visible (F8).
export const ACTIVE_WINDOW_MS = 10 * 60 * 1000;
// The Redis presence key outlives a tab's 5-minute refresh by a minute.
export const PRESENCE_TTL_SECONDS = 6 * 60;
