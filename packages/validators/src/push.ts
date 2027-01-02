import { z } from "zod";

const id = z.string().cuid();

// Installable app and web push (real time FRD, FR-56 to FR-63).
export const PUSH_DEVICES_MAX = 10;
// Minutes after midnight in the member's time zone.
export const QUIET_MINUTE_MAX = 1439;

const base64url = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+={0,2}$/, "Not a valid key.");

export const subscribePushInputSchema = z.object({
  endpoint: z.string().url().max(2048).refine((value) => value.startsWith("https://"), "Push endpoints use https."),
  keys: z.object({
    p256dh: base64url(200),
    auth: base64url(100),
  }),
  // "Chrome on Windows", worked out in the browser.
  deviceLabel: z.string().trim().min(1).max(80),
});

export const unsubscribePushInputSchema = z.object({ endpoint: z.string().url().max(2048) });

export const pushDeviceRefInputSchema = z.object({ deviceId: id });

// A test push to one device, or to all of them.
export const testPushInputSchema = z.object({ deviceId: id.optional() });

const minute = z.number().int().min(0).max(QUIET_MINUTE_MAX);

export const setPushSettingsInputSchema = z.object({
  pushPreviews: z.boolean().optional(),
  // Both set, or both null to turn quiet hours off (FR-61).
  quietStart: minute.nullable().optional(),
  quietEnd: minute.nullable().optional(),
}).refine((value) => (value.quietStart === undefined) === (value.quietEnd === undefined), { message: "Set a start and an end.", path: ["quietEnd"] })
  .refine((value) => (value.quietStart === null) === (value.quietEnd === null), { message: "Set a start and an end.", path: ["quietEnd"] })
  .refine((value) => value.pushPreviews !== undefined || value.quietStart !== undefined, { message: "Choose something to change." });

// The service worker reports a push that was opened (FR-60).
export const pushOpenedInputSchema = z.object({ notificationId: id });

// ---------------------------------------------------------------------------
// Output types (TDD, APIs)
// ---------------------------------------------------------------------------

export type PushConfig = {
  // Whether VAPID keys are set on this server.
  enabled: boolean;
  publicKey: string | null;
};

export type PushDevice = {
  id: string;
  deviceLabel: string;
  createdAt: Date;
  lastSuccessAt: Date | null;
};

export type PushSettings = {
  pushPreviews: boolean;
  quietStart: number | null;
  quietEnd: number | null;
  timeZone: string;
};

// What a push carries (TDD, Background work). Body is generic with previews off.
export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
  notificationId: string;
  // Unread direct messages and mentions, for the app badge (FR-62).
  badge?: number;
};

export type PushTestResult = {
  // Devices the push service accepted it for, and dead ones removed (FR-63).
  sent: number;
  removed: number;
};

// The app badge: unread direct messages and mentions (FR-62).
export type PushBadge = { count: number };

export type SubscribePushInput = z.infer<typeof subscribePushInputSchema>;
export type UnsubscribePushInput = z.infer<typeof unsubscribePushInputSchema>;
export type PushDeviceRefInput = z.infer<typeof pushDeviceRefInputSchema>;
export type TestPushInput = z.infer<typeof testPushInputSchema>;
export type SetPushSettingsInput = z.infer<typeof setPushSettingsInputSchema>;
export type PushOpenedInput = z.infer<typeof pushOpenedInputSchema>;
