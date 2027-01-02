import webpush from "web-push";
import type {
  PushBadge,
  PushConfig,
  PushDevice,
  PushDeviceRefInput,
  PushPayload,
  PushSettings,
  PushTestResult,
  SetPushSettingsInput,
  SubscribePushInput,
  TestPushInput,
  UnsubscribePushInput,
} from "@repo/validators/push";

import type { ConversationKind, NotificationType, Prisma } from "../../app/generated/prisma/client";
import { conversationLabel } from "../../lib/realtime/labels";
import { PUSH_DEVICES_MAX } from "../../lib/realtime/limits";
import { inQuietHours, minuteOfDay } from "../../lib/realtime/zoned";
import { redis } from "../cache/redis";
import { prisma } from "../db/prisma";
import { env } from "../env";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { activityActorLabel } from "./activity.service";
import { isHeld as isWorkspaceHeld } from "../two-step/context";
import { heldPairs } from "../two-step/requirement";

// Web push (real time TDD, Background work; FRD F14, FR-58 to FR-63).
//
// - A device is a PushSubscription the browser gave us (endpoint and keys),
//   labelled "Chrome on Windows". Endpoints are capability URLs: only this
//   service reads them, and they are deleted on removal, on sign-out on that
//   device and when the push service says they are gone (404 or 410).
// - deliverForNotifications runs in the queue consumer right after
//   notifications are written. It skips people who are looking at Commons
//   (the presence mirror in Redis), in do not disturb or in quiet hours; held
//   pushes are dropped and the in-app notification stays. One conversation's
//   pushes replace each other on the device (tag and Topic) and go out at most
//   once per 30 seconds (SET NX EX 30).
// - Sending never throws into the caller: in-app delivery is never blocked or
//   undone by a push failure (FR-63).
// - Without VAPID keys push is off: devices can't be added and nothing is
//   sent; previews and quiet hours can still be saved.

type RequestContext = { requestId: string };

export const PUSH_KINDS: ReadonlySet<NotificationType> = new Set<NotificationType>([
  "DIRECT_MESSAGE", "CHANNEL_MESSAGE", "MENTION", "CHANNEL_ADDED",
  "REMINDER_DUE", "SCHEDULED_SEND_FAILED", "POLL_CLOSED", "REVIEW_REQUESTED",
]);

// The badge counts these while unread (FR-62).
const BADGE_KINDS: NotificationType[] = ["DIRECT_MESSAGE", "MENTION"];

export const PUSH_TTL_SECONDS = 3_600;
export const PUSH_COLLAPSE_SECONDS = 30;
export const PUSH_PREVIEW_MAX = 120;
const SEND_TIMEOUT_MS = 10_000;

export const PUSH_COPY = {
  notSetUp: "Push isn't set up on this server yet.",
  tooMany: `You can get push on up to ${PUSH_DEVICES_MAX} devices. Remove one first.`,
  notFound: "Device not found.",
  noDevices: "Push is off on all your devices.",
  testTitle: "Commons",
  testBody: "Push works on this device.",
} as const;

export const pushCollapseKey = (userId: string, conversationId: string) => `push:${userId}:${conversationId}`;

// What the queue consumer hands over: newly written notification rows.
export type PushableNotification = {
  id: string;
  recipientUserId: string;
  workspaceId: string;
  type: NotificationType;
  message: string;
  conversationId: string | null;
  messageId?: string | null;
  discussionId: string | null;
  metadata?: Prisma.JsonValue | null;
};

type Vapid = { publicKey: string; privateKey: string; subject: string };

function vapid(): Vapid | null {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return null;
  return { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

type PushTarget = { id: string; endpoint: string; p256dh: string; auth: string };
type SendOptions = { urgency: "normal" | "high"; topic?: string };
type SendResult = { ok: true } | { ok: false; gone: boolean; status: number | null; error?: unknown };

// web-push builds the request (VAPID JWT and the aes128gcm body, RFC 8291 and
// 8292); fetch sends it, so a timeout applies and tests can use a plain local
// endpoint.
async function send(keys: Vapid, target: PushTarget, payload: PushPayload, options: SendOptions): Promise<SendResult> {
  try {
    const request = webpush.generateRequestDetails(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
      {
        TTL: PUSH_TTL_SECONDS,
        urgency: options.urgency,
        ...(options.topic ? { topic: options.topic } : {}),
        vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
      },
    );
    const response = await fetch(request.endpoint, {
      method: request.method,
      headers: request.headers as Record<string, string>,
      body: request.body ? new Uint8Array(request.body) : undefined,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (response.ok) return { ok: true };
    return { ok: false, gone: response.status === 404 || response.status === 410, status: response.status };
  } catch (error) {
    return { ok: false, gone: false, status: null, error };
  }
}

function safeHost(endpoint: string): string | null {
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}

// Sends one payload to some devices, deletes dead subscriptions and records
// successes. Returns how many were accepted and how many were removed.
async function sendToDevices(keys: Vapid, devices: PushTarget[], payload: PushPayload, options: SendOptions): Promise<PushTestResult> {
  const results = await Promise.all(devices.map(async (device) => ({ device, result: await send(keys, device, payload, options) })));
  const delivered: string[] = [];
  const gone: string[] = [];
  for (const { device, result } of results) {
    if (result.ok) {
      delivered.push(device.id);
      continue;
    }
    if (result.gone) {
      gone.push(device.id);
      continue;
    }
    // Logged, never retried (FR-63). The endpoint is a capability URL: only its host is logged.
    const host = safeHost(device.endpoint);
    captureError(result.error ?? new Error(`Push service answered ${result.status}`), { area: "push", status: result.status, host });
    console.warn(JSON.stringify({ level: "WARN", event: "push.send.failed", status: result.status, host, timestamp: new Date().toISOString() }));
  }
  await Promise.all([
    delivered.length ? prisma.pushSubscription.updateMany({ where: { id: { in: delivered } }, data: { lastSuccessAt: new Date() } }) : null,
    gone.length ? prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } }) : null,
  ]);
  return { sent: delivered.length, removed: gone.length };
}

// ---------------------------------------------------------------------------
// When and what (FR-59 to FR-61)
// ---------------------------------------------------------------------------

type Held = { dndUntil: Date | null; timeZone: string; quietStart: number | null; quietEnd: number | null };

// Do not disturb or quiet hours hold push (FR-31, FR-61).
export function isHeld(preference: Held | null | undefined, now: Date): boolean {
  if (!preference) return false;
  if (preference.dndUntil && preference.dndUntil > now) return true;
  if (preference.quietStart === null || preference.quietEnd === null) return false;
  let minute: number;
  try {
    minute = minuteOfDay(now, preference.timeZone);
  } catch {
    minute = minuteOfDay(now, "UTC");
  }
  return inQuietHours(minute, preference.quietStart, preference.quietEnd);
}

// "Visible" in the FRD's sense: a tab reported visible in the last 6 minutes
// (presence:<userId>, written by presence.set). Redis being down reads as not
// visible, so push still goes out.
async function visibleUsers(userIds: string[]): Promise<Set<string>> {
  const visible = new Set<string>();
  if (!userIds.length) return visible;
  try {
    const values = await redis.mget(...userIds.map((userId) => `presence:${userId}`));
    userIds.forEach((userId, index) => {
      const raw = values[index];
      if (!raw) return;
      try {
        if ((JSON.parse(raw) as { visible?: unknown }).visible === true) visible.add(userId);
      } catch {
        // An unreadable value counts as not visible.
      }
    });
  } catch (error) {
    captureError(error, { area: "push", step: "presence" });
  }
  return visible;
}

// At most one push per person and conversation every 30 seconds. Redis being
// down lets the push through (its tag still collapses it on the device).
async function claimCollapse(userId: string, conversationId: string): Promise<boolean> {
  try {
    return (await redis.set(pushCollapseKey(userId, conversationId), "1", "EX", PUSH_COLLAPSE_SECONDS, "NX")) === "OK";
  } catch (error) {
    captureError(error, { area: "push", step: "collapse" });
    return true;
  }
}

// Markdown to one line of plain text, cut at 120 characters (FR-60).
export function previewText(body: string, max = PUSH_PREVIEW_MAX): string {
  const plain = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

// Where a push opens Commons: the same place the Inbox links to
// (notificationHref in NotificationDropdown).
export function pushUrl(row: Pick<PushableNotification, "type" | "workspaceId" | "conversationId" | "messageId" | "discussionId" | "metadata">): string {
  const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {};
  if (row.type === "SCHEDULED_SEND_FAILED") return "/scheduled";
  if (row.conversationId) return `/workspace/${row.workspaceId}/c/${row.conversationId}${row.messageId ? `?m=${row.messageId}` : ""}`;
  if (row.discussionId) return `/workspace/${row.workspaceId}/discussions/${row.discussionId}`;
  if (typeof metadata.decisionId === "string") return `/workspace/${row.workspaceId}/decisions/${metadata.decisionId}`;
  if (row.type === "REMINDER_DUE") return "/scheduled/reminders";
  return `/workspace/${row.workspaceId}`;
}

const ITEM_LABELS: Partial<Record<NotificationType, string>> = {
  REMINDER_DUE: "Reminder",
  SCHEDULED_SEND_FAILED: "Scheduled message",
  POLL_CLOSED: "Poll closed",
  REVIEW_REQUESTED: "Review requested",
  CHANNEL_ADDED: "Added to a channel",
};

export type PayloadContext = {
  workspaces: Map<string, string>;
  conversations: Map<string, { kind: ConversationKind; name: string | null; members: { userId: string; label: string }[] }>;
  messages: Map<string, { body: string; kind: string; deletedAt: Date | null; author: string }>;
  discussions: Map<string, string>;
};

async function loadContext(rows: PushableNotification[]): Promise<PayloadContext> {
  const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))];
  const [workspaces, conversations, messages, discussions] = await Promise.all([
    prisma.workspace.findMany({ where: { id: { in: unique(rows.map((row) => row.workspaceId)) } }, select: { id: true, name: true } }),
    prisma.conversation.findMany({
      where: { id: { in: unique(rows.map((row) => row.conversationId)) } },
      select: {
        id: true, kind: true, name: true,
        members: { select: { userId: true, membership: { select: { user: { select: { name: true, username: true } } } } }, take: 12 },
      },
    }),
    prisma.message.findMany({
      where: { id: { in: unique(rows.map((row) => row.messageId)) } },
      select: { id: true, body: true, kind: true, deletedAt: true, authorLabel: true, author: { select: { name: true, username: true } } },
    }),
    prisma.discussion.findMany({ where: { id: { in: unique(rows.map((row) => row.discussionId)) } }, select: { id: true, title: true } }),
  ]);
  return {
    workspaces: new Map(workspaces.map((workspace) => [workspace.id, workspace.name])),
    conversations: new Map(conversations.map((conversation) => [conversation.id, {
      kind: conversation.kind,
      name: conversation.name,
      members: conversation.members.map((member) => ({ userId: member.userId, label: activityActorLabel(member.membership.user) })),
    }])),
    messages: new Map(messages.map((message) => [message.id, {
      body: message.body,
      kind: message.kind,
      deletedAt: message.deletedAt,
      author: message.author ? activityActorLabel(message.author) : message.authorLabel,
    }])),
    discussions: new Map(discussions.map((discussion) => [discussion.id, discussion.title])),
  };
}

// Title: the workspace and the conversation or item. Body: the message's
// first 120 characters, or "New message from Ada" with previews off;
// otherwise the in-app text, which never holds more than the recipient may
// see (FR-60).
export function buildPayload(row: PushableNotification, context: PayloadContext, previews: boolean, badge?: number): PushPayload {
  const workspace = context.workspaces.get(row.workspaceId) ?? "Commons";
  const conversation = row.conversationId ? context.conversations.get(row.conversationId) : undefined;
  const message = row.messageId ? context.messages.get(row.messageId) : undefined;
  const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {};

  let place: string | undefined;
  if (conversation) {
    const others = conversation.members.filter((member) => member.userId !== row.recipientUserId);
    place = conversation.kind === "DIRECT" && message ? message.author : conversationLabel({ kind: conversation.kind, name: conversation.name, others });
  } else if (row.discussionId && context.discussions.has(row.discussionId)) {
    place = context.discussions.get(row.discussionId);
  } else if (typeof metadata.question === "string") {
    place = metadata.question;
  } else {
    place = ITEM_LABELS[row.type];
  }
  const title = previewText(place ? `${workspace} · ${place}` : workspace, 80);

  let body = row.message;
  if (message && !previews) body = `New message from ${message.author}`;
  else if (message && !message.deletedAt && message.kind === "USER") body = previewText(message.body) || row.message;

  return {
    title,
    body,
    url: pushUrl(row),
    tag: row.conversationId ?? row.id,
    notificationId: row.id,
    ...(badge === undefined ? {} : { badge }),
  };
}

async function badgeCounts(userIds: string[]): Promise<Map<string, number>> {
  if (!userIds.length) return new Map();
  const [groups, waiting] = await Promise.all([
    prisma.notification.groupBy({
      by: ["recipientUserId", "workspaceId"],
      where: { recipientUserId: { in: userIds }, readAt: null, type: { in: BADGE_KINDS } },
      _count: { _all: true },
    }),
    heldPairs(userIds),
  ]);
  const counts = new Map<string, number>();
  for (const { recipientUserId, workspaceId, _count } of groups) {
    // Not what waits for their two-step sign-in (H7 FR-84).
    if (waiting.has(recipientUserId, workspaceId) || isWorkspaceHeld(workspaceId, recipientUserId)) continue;
    counts.set(recipientUserId, (counts.get(recipientUserId) ?? 0) + _count._all);
  }
  return counts;
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

const deviceSelect = { id: true, deviceLabel: true, createdAt: true, lastSuccessAt: true } as const;
const settingsSelect = { pushPreviews: true, quietStart: true, quietEnd: true, timeZone: true } as const;
// Devices and push settings show live in the member's other tabs.
const changed = (userId: string) => emitLive({ k: "push.changed", u: userId, by: userId });

export const pushService = {
  config(): PushConfig {
    const keys = vapid();
    return { enabled: Boolean(keys), publicKey: keys?.publicKey ?? null };
  },

  // Turns push on for this browser (FR-58). The same endpoint again updates
  // its keys and label; an endpoint another account used on this browser
  // moves to this one.
  async subscribe(userId: string, input: SubscribePushInput, context: RequestContext): Promise<PushDevice> {
    if (!vapid()) throw new AppError("SERVICE_UNAVAILABLE", PUSH_COPY.notSetUp);
    const { device, previousUserId } = await prisma.$transaction(async (tx) => {
      // One member's subscribes run one at a time, so two tabs can't pass the limit together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`push:${userId}`}))`;
      const existing = await tx.pushSubscription.findUnique({ where: { endpoint: input.endpoint }, select: { userId: true } });
      if (existing?.userId !== userId) {
        const count = await tx.pushSubscription.count({ where: { userId } });
        if (count >= PUSH_DEVICES_MAX) throw new AppError("BAD_REQUEST", PUSH_COPY.tooMany);
      }
      const keys = { p256dh: input.keys.p256dh, auth: input.keys.auth, deviceLabel: input.deviceLabel };
      const device = await tx.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { userId, endpoint: input.endpoint, ...keys },
        update: { userId, ...keys },
        select: deviceSelect,
      });
      return { device, previousUserId: existing?.userId ?? null };
    });
    if (previousUserId && previousUserId !== userId) changed(previousUserId);
    changed(userId);
    console.info(JSON.stringify({ level: "INFO", event: "push.subscribed", requestId: context.requestId, userId, deviceId: device.id, timestamp: new Date().toISOString() }));
    return device;
  },

  // This browser stops push, for example on sign-out (FR-58). Repeating it is harmless.
  async unsubscribe(userId: string, input: UnsubscribePushInput): Promise<{ removed: boolean }> {
    const { count } = await prisma.pushSubscription.deleteMany({ where: { userId, endpoint: input.endpoint } });
    if (count) changed(userId);
    return { removed: count > 0 };
  },

  async devices(userId: string): Promise<PushDevice[]> {
    return prisma.pushSubscription.findMany({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: deviceSelect });
  },

  async remove(userId: string, input: PushDeviceRefInput): Promise<{ success: true }> {
    const { count } = await prisma.pushSubscription.deleteMany({ where: { id: input.deviceId, userId } });
    if (!count) throw new AppError("NOT_FOUND", PUSH_COPY.notFound);
    changed(userId);
    return { success: true };
  },

  // A test push to one device or all of them, sent now whatever the quiet
  // hours, do not disturb or visibility (F14).
  async test(userId: string, input: TestPushInput): Promise<PushTestResult> {
    const keys = vapid();
    if (!keys) throw new AppError("SERVICE_UNAVAILABLE", PUSH_COPY.notSetUp);
    const devices = await prisma.pushSubscription.findMany({
      where: { userId, ...(input.deviceId ? { id: input.deviceId } : {}) },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    });
    if (!devices.length) throw new AppError("NOT_FOUND", input.deviceId ? PUSH_COPY.notFound : PUSH_COPY.noDevices);
    const result = await sendToDevices(keys, devices, {
      title: PUSH_COPY.testTitle, body: PUSH_COPY.testBody, url: "/settings/notifications/devices", tag: "push-test", notificationId: "",
    }, { urgency: "normal" });
    // "Last used" moved, or a dead device went.
    changed(userId);
    return result;
  },

  async settings(userId: string): Promise<PushSettings> {
    const row = await prisma.userPreference.findUnique({ where: { userId }, select: settingsSelect });
    return row ?? { pushPreviews: true, quietStart: null, quietEnd: null, timeZone: "UTC" };
  },

  // Previews and quiet hours (FR-60, FR-61); quiet hours use the time zone
  // from Settings.
  async setSettings(userId: string, input: SetPushSettingsInput): Promise<PushSettings> {
    const data = {
      ...(input.pushPreviews === undefined ? {} : { pushPreviews: input.pushPreviews }),
      ...(input.quietStart === undefined ? {} : { quietStart: input.quietStart, quietEnd: input.quietEnd ?? null }),
    };
    const row = await prisma.userPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data, select: settingsSelect });
    changed(userId);
    return row;
  },

  async badge(userId: string): Promise<PushBadge> {
    return { count: (await badgeCounts([userId])).get(userId) ?? 0 };
  },

  // One message to one person that belongs to no workspace, such as a finding
  // for a curator (Public Premises FR-18). The same devices and the same quiet
  // hours, do not disturb and visibility as below. Never throws.
  async sendToUser(userId: string, message: { title: string; body: string; url: string; tag: string }, now: Date = new Date()): Promise<void> {
    try {
      const keys = vapid();
      if (!keys) return;
      const devices = await prisma.pushSubscription.findMany({ where: { userId }, select: { id: true, endpoint: true, p256dh: true, auth: true } });
      if (!devices.length) return;
      const [preference, visible] = await Promise.all([
        prisma.userPreference.findUnique({ where: { userId }, select: { dndUntil: true, timeZone: true, quietStart: true, quietEnd: true } }),
        visibleUsers([userId]),
      ]);
      if (visible.has(userId) || isHeld(preference, now)) return;
      await sendToDevices(keys, devices, { ...message, title: previewText(message.title, 80), body: previewText(message.body), notificationId: "" }, { urgency: "normal" });
    } catch (error) {
      captureError(error, { area: "push", step: "send-to-user" });
    }
  },

  // Sends newly written notifications of push kinds to the recipients'
  // devices, unless they are visible, in do not disturb or in quiet hours.
  // Never throws: in-app delivery is never blocked (FR-63).
  async deliverForNotifications(rows: PushableNotification[], now: Date = new Date()): Promise<void> {
    try {
      const keys = vapid();
      const pushable = rows.filter((row) => PUSH_KINDS.has(row.type));
      if (!keys || !pushable.length) return;

      const recipients = [...new Set(pushable.map((row) => row.recipientUserId))];
      const subscriptions = await prisma.pushSubscription.findMany({
        where: { userId: { in: recipients } },
        select: { id: true, userId: true, endpoint: true, p256dh: true, auth: true },
      });
      if (!subscriptions.length) return;
      const withDevices = new Set(subscriptions.map((subscription) => subscription.userId));

      const [preferences, visible, waiting] = await Promise.all([
        prisma.userPreference.findMany({
          where: { userId: { in: [...withDevices] } },
          select: { userId: true, pushPreviews: true, dndUntil: true, timeZone: true, quietStart: true, quietEnd: true },
        }),
        visibleUsers([...withDevices]),
        heldPairs([...withDevices]),
      ]);
      const preferenceOf = new Map(preferences.map((preference) => [preference.userId, preference]));

      const due: PushableNotification[] = [];
      for (const row of pushable) {
        const userId = row.recipientUserId;
        if (waiting.has(userId, row.workspaceId)) continue;
        if (!withDevices.has(userId) || visible.has(userId) || isHeld(preferenceOf.get(userId), now)) continue;
        if (row.conversationId && !(await claimCollapse(userId, row.conversationId))) continue;
        due.push(row);
      }
      if (!due.length) return;

      const [context, badges] = await Promise.all([loadContext(due), badgeCounts([...new Set(due.map((row) => row.recipientUserId))])]);
      await Promise.all(due.map((row) => sendToDevices(
        keys,
        subscriptions.filter((subscription) => subscription.userId === row.recipientUserId),
        buildPayload(row, context, preferenceOf.get(row.recipientUserId)?.pushPreviews ?? true, badges.get(row.recipientUserId) ?? 0),
        {
          urgency: row.type === "DIRECT_MESSAGE" || row.type === "MENTION" ? "high" : "normal",
          ...(row.conversationId ? { topic: row.conversationId } : {}),
        },
      )));
    } catch (error) {
      captureError(error, { area: "push", step: "deliver" });
      console.error(JSON.stringify({ level: "ERROR", event: "push.deliver.failed", error: String(error), timestamp: new Date().toISOString() }));
    }
  },
};
