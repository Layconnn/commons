// The browser side of push and installing (real time FRD, F14, FR-56 to
// FR-58). Pure helpers, so they can be unit tested without a browser.

// "Chrome on Windows", the label a device gets in Devices and push (FR-58).
export function deviceLabel(userAgent: string): string {
  const ua = userAgent || "";
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
      : /SamsungBrowser\//.test(ua) ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(ua) ? "Firefox"
          : /CriOS\/|Chrome\//.test(ua) ? "Chrome"
            : /Safari\//.test(ua) ? "Safari"
              : "Browser";
  const os = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
      : /Android/.test(ua) ? "Android"
        : /Windows/.test(ua) ? "Windows"
          : /Mac OS X|Macintosh/.test(ua) ? "Mac"
            : /CrOS/.test(ua) ? "ChromeOS"
              : /Linux/.test(ua) ? "Linux"
                : "this device";
  return os === "this device" ? `${browser} on this device` : `${browser} on ${os}`;
}

// iPhone and iPad (including iPadOS that reports itself as a Mac with touch).
export function isAppleMobile(userAgent: string, maxTouchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export type PushSupport = "supported" | "unsupported" | "ios-needs-install";

// Whether this browser can receive push. On iPhone and iPad only the
// installed app can (Safari 16.4 and later).
export function pushSupport(env: { userAgent: string; maxTouchPoints?: number; hasServiceWorker: boolean; hasPushManager: boolean; hasNotification: boolean; standalone: boolean }): PushSupport {
  if (env.hasServiceWorker && env.hasPushManager && env.hasNotification) return "supported";
  if (isAppleMobile(env.userAgent, env.maxTouchPoints) && !env.standalone) return "ios-needs-install";
  return "unsupported";
}

// The VAPID public key, as PushManager.subscribe wants it.
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

// "HH:MM" for an <input type="time"> and back, for quiet hours (FR-61).
export function minuteToTime(minute: number): string {
  const safe = Math.min(1439, Math.max(0, Math.round(minute)));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function timeToMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

// The visit count that brings the install banner, once (F14).
export const INSTALL_BANNER_AFTER_VISITS = 3;
