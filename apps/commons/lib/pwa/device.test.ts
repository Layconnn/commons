import { describe, expect, it } from "vitest";

import { base64UrlToBytes, deviceLabel, isAppleMobile, minuteToTime, pushSupport, timeToMinute } from "./device";

// The browser side of installing and push (real time FRD, F14, FR-56 to FR-61).
const UA = {
  chromeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  edgeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  firefoxLinux: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  safariMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
};

describe("deviceLabel", () => {
  it("names the browser and the system", () => {
    expect(deviceLabel(UA.chromeWindows)).toBe("Chrome on Windows");
    expect(deviceLabel(UA.edgeWindows)).toBe("Edge on Windows");
    expect(deviceLabel(UA.firefoxLinux)).toBe("Firefox on Linux");
    expect(deviceLabel(UA.safariMac)).toBe("Safari on Mac");
    expect(deviceLabel(UA.safariIphone)).toBe("Safari on iPhone");
    expect(deviceLabel(UA.chromeAndroid)).toBe("Chrome on Android");
    expect(deviceLabel(UA.samsung)).toBe("Samsung Internet on Android");
    expect(deviceLabel("")).toBe("Browser on this device");
  });
});

describe("pushSupport", () => {
  const browser = { hasServiceWorker: true, hasPushManager: true, hasNotification: true, standalone: false };

  it("is supported where the browser has the push APIs", () => {
    expect(pushSupport({ ...browser, userAgent: UA.chromeWindows })).toBe("supported");
  });

  it("asks iPhone and iPad to add Commons to the Home Screen first", () => {
    const safari = { userAgent: UA.safariIphone, hasServiceWorker: true, hasPushManager: false, hasNotification: false, standalone: false };
    expect(pushSupport(safari)).toBe("ios-needs-install");
    // iPadOS reports itself as a Mac with touch.
    expect(isAppleMobile(UA.safariMac, 5)).toBe(true);
    expect(isAppleMobile(UA.safariMac, 0)).toBe(false);
    // Installed but too old for push.
    expect(pushSupport({ ...safari, standalone: true })).toBe("unsupported");
  });

  it("says when a browser can't receive push", () => {
    expect(pushSupport({ ...browser, hasPushManager: false, userAgent: UA.firefoxLinux })).toBe("unsupported");
  });
});

describe("helpers", () => {
  it("turns the VAPID key into bytes", () => {
    expect([...base64UrlToBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });

  it("converts quiet hours to and from time fields", () => {
    expect(minuteToTime(0)).toBe("00:00");
    expect(minuteToTime(22 * 60 + 5)).toBe("22:05");
    expect(minuteToTime(5000)).toBe("23:59");
    expect(timeToMinute("07:30")).toBe(450);
    expect(timeToMinute("24:00")).toBeNull();
    expect(timeToMinute("")).toBeNull();
  });
});
