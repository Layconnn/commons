"use client";

// The service worker and this browser's push subscription (FR-57, FR-58).

export const SW_URL = "/sw.js";

export function serviceWorkerSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

// The registration, registering the worker if this page has not yet (the
// registrar only registers in production builds).
export async function ensureRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  return navigator.serviceWorker.ready;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!serviceWorkerSupported() || typeof window === "undefined" || !("PushManager" in window)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return (await registration?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

// The keys PushManager gave, as the server stores them.
export function subscriptionKeys(subscription: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } | null {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
}

// Signing out on this device stops push here (FR-58): the server forgets the
// subscription and the browser drops it. Best effort, never longer than 3 s.
export async function forgetPushOnThisDevice(unsubscribe: (endpoint: string) => Promise<unknown>): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const work = (async () => {
    await unsubscribe(subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe().catch(() => false);
  })();
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 3_000))]);
}

// The installed app's badge (FR-62), where the Badging API exists.
export function setAppBadge(count: number) {
  if (typeof navigator === "undefined") return;
  const badging = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (count > 0) void badging.setAppBadge?.(count).catch(() => undefined);
  else void badging.clearAppBadge?.().catch(() => undefined);
}
