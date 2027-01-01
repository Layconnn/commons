import {
  type MemberStatus,
  type PresenceListInput,
  type PresenceReport,
  type PresenceState,
  type PresenceStateValue,
  type PresenceStatusesInput,
  type SetAwayInput,
  type SetDndInput,
  type SetPresenceInput,
  type SetStatusInput,
  type StatusClearAfter,
  type TypingInput,
} from "@repo/validators/presence";

import { PRESENCE_TTL_SECONDS, TYPING_ENABLED, TYPING_MAX_PARTICIPANTS, TYPING_THROTTLE_SECONDS } from "../../lib/realtime/limits";
import { endOfToday, endOfWeek } from "../../lib/realtime/zoned";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { liveDriver } from "../live/drivers";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { emitConversation } from "../realtime/audience";
import { requireConversation } from "./conversation.access";
import { fullMemberWhere, isFullMemberOf } from "../enterprise/membership";

// Presence, do not disturb, status and typing (real time FRD, F8 and F9;
// FR-30 to FR-34, NFR-10; TDD, "Presence and typing on the existing channels").
//
// - Presence: in production browsers take part in Ably presence on their
//   workspace channels. Every tab also reports its state here (presence.set on
//   transitions and every 5 minutes while visible, and a beacon when it is
//   hidden), mirrored in Redis as presence:<userId> for 6 minutes. The mirror
//   powers the local driver (development and CI), @here (FR-23) and push,
//   which skips people looking at Commons (FR-59). Presence is never stored in
//   Postgres.
// - Do not disturb, "Set yourself as away" and the status live in
//   UserPreference, travel as presence.changed and end by themselves: readers
//   compare the expiry with now, nothing runs at the expiry.
// - Typing goes through the server: access is checked, SET NX EX 3 throttles
//   it to one notice per person per conversation every 3 seconds, and the
//   notice goes to the conversation's audience (private ones only on the
//   participants' own channels). It is never stored.

type StoredPresence = { state: PresenceReport; visible: boolean; at: number };

// The longest do not disturb a member can set at once.
export const DND_MAX_DAYS = 30;
const DND_MAX_MS = DND_MAX_DAYS * 24 * 60 * 60 * 1000;
export const DND_IN_PAST = "Choose a time in the future.";
export const DND_TOO_FAR = `Choose a time in the next ${DND_MAX_DAYS} days.`;
const NOT_MEMBER = "Workspace not found.";

export const presenceKey = (userId: string) => `presence:${userId}`;
export const typingKey = (conversationId: string, userId: string) => `typing:${conversationId}:${userId}`;

const statusSelect = { statusEmoji: true, statusText: true, statusExpiresAt: true, dndUntil: true, setAway: true } as const;
type StatusRow = { statusEmoji: string | null; statusText: string | null; statusExpiresAt: Date | null; dndUntil: Date | null; setAway: boolean };

// When "Clear after" ends (FRD, States and copy). "Today" and "This week" end
// in the member's own time zone.
export function statusExpiry(clearAfter: StatusClearAfter, now: Date, timeZone: string): Date | null {
  switch (clearAfter) {
    case "30m": return new Date(now.getTime() + 30 * 60 * 1000);
    case "1h": return new Date(now.getTime() + 60 * 60 * 1000);
    case "4h": return new Date(now.getTime() + 4 * 60 * 60 * 1000);
    case "today": return endOfToday(now, timeZone);
    case "week": return endOfWeek(now, timeZone);
    case "never": return null;
  }
}

// A preference row as others see it now: an expired status or do not
// disturb reads as none (no job clears them).
export function visibleStatus(userId: string, row: StatusRow | null | undefined, now: Date): MemberStatus {
  const statusLive = Boolean(row?.statusText) && (!row?.statusExpiresAt || row.statusExpiresAt > now);
  const dndLive = Boolean(row?.dndUntil && row.dndUntil > now);
  return {
    userId,
    statusEmoji: statusLive ? row?.statusEmoji ?? null : null,
    statusText: statusLive ? row?.statusText ?? null : null,
    statusExpiresAt: statusLive ? row?.statusExpiresAt ?? null : null,
    dndUntil: dndLive ? row?.dndUntil ?? null : null,
    setAway: row?.setAway ?? false,
  };
}

const hasAnything = (status: MemberStatus) => Boolean(status.statusText || status.dndUntil || status.setAway);

// What others see (FR-30, FR-31): do not disturb first, then "Set yourself as
// away", then whether a tab reported active in the last 6 minutes.
export function shownState(stored: StoredPresence | null, status: Pick<MemberStatus, "dndUntil" | "setAway"> | null, now: Date): PresenceStateValue {
  if (status?.dndUntil && status.dndUntil > now) return "dnd";
  if (status?.setAway) return "away";
  return stored?.state === "active" ? "active" : "away";
}

function parseStored(raw: string | null): StoredPresence | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredPresence>;
    if (value.state !== "active" && value.state !== "idle" && value.state !== "hidden") return null;
    return { state: value.state, visible: value.visible === true, at: Number(value.at) || 0 };
  } catch {
    return null;
  }
}

// Presence is a convenience: when Redis is unreachable everyone reads as away
// and nothing fails (NFR-1).
async function readStored(userIds: string[]): Promise<Map<string, StoredPresence>> {
  const found = new Map<string, StoredPresence>();
  if (!userIds.length) return found;
  try {
    for (let start = 0; start < userIds.length; start += 500) {
      const ids = userIds.slice(start, start + 500);
      const values = await redis.mget(...ids.map(presenceKey));
      ids.forEach((userId, index) => {
        const stored = parseStored(values[index] ?? null);
        if (stored) found.set(userId, stored);
      });
    }
  } catch (error) {
    captureError(error, { area: "presence", step: "read" });
  }
  return found;
}

async function requireMember(workspaceId: string, userId: string): Promise<void> {
  const member = await prisma.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId), select: { userId: true } });
  if (!member) throw new AppError("NOT_FOUND", NOT_MEMBER);
}

// Tells every workspace the member shares, and their own tabs (the account
// menu), that what others see of them changed.
async function announce(userId: string): Promise<void> {
  const memberships = await prisma.workspaceMember.findMany({ where: fullMemberWhere(undefined, userId), select: { workspaceId: true } });
  for (const { workspaceId } of memberships) emitLive({ k: "presence.changed", w: workspaceId, by: userId });
  emitLive({ k: "presence.changed", u: userId, by: userId });
}

async function writeStatus(userId: string, data: Partial<StatusRow>): Promise<MemberStatus> {
  const row = await prisma.userPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data, select: statusSelect });
  await announce(userId);
  return visibleStatus(userId, row, new Date());
}

export const presenceService = {
  // One tab's report (FR-30). With the local driver, a change in what others
  // see is announced; with Ably, presence itself tells them.
  async set(userId: string, input: SetPresenceInput, now = Date.now()): Promise<{ ok: true }> {
    const next: StoredPresence = { state: input.state, visible: input.state !== "hidden", at: now };
    let previous: StoredPresence | null = null;
    try {
      previous = parseStored(await redis.get(presenceKey(userId)));
      await redis.set(presenceKey(userId), JSON.stringify(next), "EX", PRESENCE_TTL_SECONDS);
    } catch (error) {
      captureError(error, { area: "presence", step: "set" });
      return { ok: true };
    }
    const changed = (previous?.state === "active") !== (next.state === "active");
    if (changed && liveDriver()?.name === "local") await announce(userId);
    return { ok: true };
  },

  // Every member's state as the Redis mirror and their preferences see it:
  // the local driver's presence (Ably presence gives the same in production).
  async list(userId: string, input: PresenceListInput, now = new Date()): Promise<PresenceState[]> {
    await requireMember(input.workspaceId, userId);
    const members = await prisma.workspaceMember.findMany({
      where: fullMemberWhere(input.workspaceId),
      select: { userId: true, user: { select: { preference: { select: { dndUntil: true, setAway: true } } } } },
      orderBy: { userId: "asc" },
    });
    const stored = await readStored(members.map((member) => member.userId));
    return members.map((member) => ({
      userId: member.userId,
      state: shownState(stored.get(member.userId) ?? null, member.user.preference ?? null, now),
    }));
  },

  // Do not disturb, away and status for the workspace's members who have any
  // (FR-31, FR-32). Members without one are left out.
  async statuses(userId: string, input: PresenceStatusesInput, now = new Date()): Promise<MemberStatus[]> {
    await requireMember(input.workspaceId, userId);
    const rows = await prisma.userPreference.findMany({
      where: {
        user: { memberships: isFullMemberOf(input.workspaceId) },
        OR: [{ statusText: { not: null } }, { dndUntil: { gt: now } }, { setAway: true }],
      },
      select: { userId: true, ...statusSelect },
      orderBy: { userId: "asc" },
    });
    return rows.map((row) => visibleStatus(row.userId, row, now)).filter(hasAnything);
  },

  // The member's own status, do not disturb and away, for the account menu.
  async mine(userId: string, now = new Date()): Promise<MemberStatus> {
    const row = await prisma.userPreference.findUnique({ where: { userId }, select: statusSelect });
    return visibleStatus(userId, row, now);
  },

  async setStatus(userId: string, input: SetStatusInput, now = new Date()): Promise<MemberStatus> {
    return writeStatus(userId, {
      statusEmoji: input.emoji ?? null,
      statusText: input.text,
      statusExpiresAt: statusExpiry(input.clearAfter, now, input.timeZone),
    });
  },

  async clearStatus(userId: string): Promise<MemberStatus> {
    return writeStatus(userId, { statusEmoji: null, statusText: null, statusExpiresAt: null });
  },

  // Until a time, or null to end it now (FR-31).
  async setDnd(userId: string, input: SetDndInput, now = new Date()): Promise<MemberStatus> {
    if (input.until) {
      if (input.until.getTime() <= now.getTime()) throw new AppError("BAD_REQUEST", DND_IN_PAST);
      if (input.until.getTime() - now.getTime() > DND_MAX_MS) throw new AppError("BAD_REQUEST", DND_TOO_FAR);
    }
    return writeStatus(userId, { dndUntil: input.until });
  },

  async setAway(userId: string, input: SetAwayInput): Promise<MemberStatus> {
    return writeStatus(userId, { setAway: input.away });
  },

  // A typing notice (FR-33, NFR-10). Answers whether one was sent: not when
  // typing is switched off, the conversation is too large, or the member sent
  // one in the last 3 seconds.
  async typing(userId: string, input: TypingInput): Promise<{ sent: boolean }> {
    const conversation = await requireConversation(prisma, userId, input.conversationId, "post", { workspaceId: input.workspaceId, guests: true });
    if (!TYPING_ENABLED || conversation.memberCount > TYPING_MAX_PARTICIPANTS) return { sent: false };
    let fresh: string | null = null;
    try {
      fresh = await redis.set(typingKey(conversation.id, userId), "1", "EX", TYPING_THROTTLE_SECONDS, "NX");
    } catch (error) {
      // Without the throttle, say nothing rather than risk the Ably budget.
      captureError(error, { area: "presence", step: "typing" });
      return { sent: false };
    }
    if (fresh !== "OK") return { sent: false };
    await emitConversation(conversation, { k: "typing", by: userId });
    return { sent: true };
  },

  // Of these people, who is Active now (@here, FR-23): a tab reported active
  // in the last 6 minutes, and they are neither in do not disturb nor set away.
  async activeUserIds(userIds: string[], now = new Date()): Promise<Set<string>> {
    const unique = [...new Set(userIds)];
    const stored = await readStored(unique);
    const candidates = unique.filter((userId) => stored.get(userId)?.state === "active");
    if (!candidates.length) return new Set();
    const prefs = await prisma.userPreference.findMany({ where: { userId: { in: candidates } }, select: { userId: true, dndUntil: true, setAway: true } });
    const byUser = new Map(prefs.map((row) => [row.userId, row]));
    return new Set(candidates.filter((userId) => shownState(stored.get(userId) ?? null, byUser.get(userId) ?? null, now) === "active"));
  },

  // Whether the member has Commons visible in some tab (push skips them, FR-59).
  async isVisible(userId: string): Promise<boolean> {
    return (await readStored([userId])).get(userId)?.visible ?? false;
  },
};
