import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, expectLive, signInAgain, signUp, waitUntilLive } from "../helpers/live";

// Real time, row 9 (H3 TDD, test plan; FRD F14, FR-56 to FR-61, FR-66):
// Commons is installable (manifest and icons), the service worker registers
// and shows the offline page with the network off without caching any API
// response, and Devices and push keeps a member's second device in step
// without a reload. CI sets no VAPID keys, so push itself says it isn't set
// up; delivery is covered against a fake push service by
// push.integration.test.mjs.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

test("installable: the manifest, its icons and an uncached service worker", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.status()).toBe(200);
  const manifest = await response.json();
  expect(manifest).toMatchObject({ name: "Commons", short_name: "Commons", start_url: "/workspace", display: "standalone" });
  expect(manifest.theme_color).toBeTruthy();
  expect(manifest.background_color).toBeTruthy();
  const icons = manifest.icons as Array<{ src: string; sizes: string; purpose: string }>;
  expect(icons.some((icon) => icon.sizes === "192x192" && icon.purpose === "any")).toBe(true);
  expect(icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "any")).toBe(true);
  expect(icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable")).toBe(true);
  for (const icon of icons) {
    const file = await request.get(icon.src);
    expect(file.status(), icon.src).toBe(200);
    expect(file.headers()["content-type"]).toContain("image/png");
  }
  const worker = await request.get("/sw.js");
  expect(worker.status()).toBe(200);
  expect(worker.headers()["cache-control"]).toContain("no-cache");
  const offline = await request.get("/offline");
  expect(await offline.text()).toContain("Commons will reconnect when you");
});

test("the service worker registers, serves the offline page with the network off, and never caches the API", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const { page, context } = maya;
  await page.goto("/settings/notifications");
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe("/");
  // A new worker takes over on the next load.
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 }).toBe(true);
  // The offline page and its styles are cached at install.
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/offline"))), { timeout: 15_000 }).toBe(true);

  await context.setOffline(true);
  try {
    await page.goto("/settings/notifications/devices").catch(() => undefined);
    await expect(page.getByText("You’re offline. Commons will reconnect when you’re back.", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  // Back online, the offline page reloads by itself into the page that was opening.
  await expect(page.getByRole("heading", { level: 1, name: "Devices and push" })).toBeVisible({ timeout: 15_000 });

  // Only the offline page and static files: no API response, no signed-in page.
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);
    }
    return urls;
  });
  expect(cached).toContain("/offline");
  expect(cached.filter((path) => path !== "/offline" && !path.startsWith("/_next/static/") && !path.startsWith("/icons/"))).toEqual([]);
});

test("devices and push: options saved on one device show on the other without a reload", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const phone = await signInAgain(browser, maya);
  await phone.page.setViewportSize(PHONE);

  // Reached from Settings → Notifications.
  await maya.page.goto("/settings/notifications");
  const row = maya.page.getByRole("link", { name: /Devices and push/ });
  await expect(row).toContainText("Off");
  await row.click();
  await expect(maya.page).toHaveURL(/\/settings\/notifications\/devices$/);
  await expect(maya.page.getByRole("heading", { level: 1, name: "Devices and push" })).toBeVisible();
  // CI has no VAPID keys: push says so instead of failing.
  await expect(maya.page.getByText("Push isn't set up on this server yet.")).toBeVisible();
  await expect(maya.page.getByText("Push is off on all your devices.")).toBeVisible();
  await waitUntilLive(maya.page);

  await phone.page.goto("/settings/notifications/devices");
  const phonePreviews = phone.page.getByRole("switch", { name: "Show message previews" });
  await expect(phonePreviews).toBeChecked();
  await waitUntilLive(phone.page);
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Previews off on the laptop: the phone follows (FR-60, live updates).
  await maya.page.getByText("Show message previews", { exact: true }).click();
  await expect(maya.page.getByRole("switch", { name: "Show message previews" })).not.toBeChecked();
  await expectLive(phone.page, async () => {
    await expect(phonePreviews).not.toBeChecked({ timeout: LIVE_WITHIN });
  });

  // Quiet hours on, then moved: the phone shows the times (FR-61).
  await maya.page.getByText("Quiet hours", { exact: true }).click();
  await expect(maya.page.getByLabel("From", { exact: true })).toHaveValue("22:00");
  await expectLive(phone.page, async () => {
    await expect(phone.page.getByLabel("Until", { exact: true })).toHaveValue("07:00", { timeout: LIVE_WITHIN });
  });
  await maya.page.getByLabel("Until", { exact: true }).fill("06:30");
  await maya.page.getByRole("button", { name: "Save quiet hours" }).click();
  await expectLive(phone.page, async () => {
    await expect(phone.page.getByLabel("Until", { exact: true })).toHaveValue("06:30", { timeout: LIVE_WITHIN });
  });
  await expect(phone.page.getByText("Runs overnight, from 22:00 to 06:30 the next morning.")).toBeVisible();
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Settings search finds it.
  await phone.page.goto("/settings");
  await phone.page.getByRole("searchbox", { name: "Search settings" }).fill("push");
  await expect(phone.page.getByRole("link", { name: /Devices and push/ })).toBeVisible();
});
