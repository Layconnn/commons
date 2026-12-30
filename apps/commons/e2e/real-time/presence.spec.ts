import { expect, test, type Page } from "@playwright/test";

import { expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Real time, row 5 (H3 FRD, F8; FR-30 to FR-32, FR-34, FR-66), with the local
// live driver: the manager on the members page sees Maya become Active, her
// status, do not disturb and "Set yourself as away" without a reload, each
// dot named by person, state and status; and Away once she leaves (the
// pagehide beacon). The account menu works at phone width too. Typing (FR-33) is checked in the
// conversation once the composer ships (row 3); presence.integration covers
// its throttle and audience.
test.setTimeout(120_000);

const PRESENCE_WITHIN = 15_000;
const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const members = (page: Page) => page.getByRole("list", { name: "Members" });
const dotFor = (page: Page, name: RegExp) => members(page).getByRole("img", { name });

async function openAccountMenu(page: Page) {
  await page.locator("summary", { hasText: "account menu" }).first().click();
  return page.getByRole("region", { name: "Status and availability" });
}

test("presence, status, do not disturb and away show to a teammate live", async ({ browser }) => {
  // Olu manages the workspace, so the member directory is open to him.
  const olu = await signUp(browser, "Olu");
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(olu, maya);

  // Maya has Commons open (she signed up a moment ago): Active (FR-30),
  // shown by shape and named with her state (FR-34).
  await maya.page.goto(`/workspace/${workspace.id}`);
  await waitUntilLive(maya.page);
  await olu.page.goto(`/workspace/${workspace.id}/members`);
  await waitUntilLive(olu.page);
  await expect(dotFor(olu.page, /^Maya, Active$/)).toHaveAttribute("data-presence", "active", { timeout: PRESENCE_WITHIN });

  // A status from a suggestion (FR-32).
  const menu = await openAccountMenu(maya.page);
  await menu.getByRole("button", { name: "Set a status" }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Set a status" });
  await dialog.getByRole("button", { name: /In a meeting/ }).click();
  await dialog.getByRole("button", { name: "Save status" }).click();
  await expect(dialog).toHaveCount(0);
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Active, 📅 In a meeting$/)).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(members(olu.page).getByText("📅 In a meeting")).toBeVisible();
  });

  // Do not disturb for an hour, then ended early (FR-31).
  const again = await openAccountMenu(maya.page);
  await again.getByRole("button", { name: "Do not disturb", exact: true }).click();
  await again.getByRole("button", { name: "1 hour", exact: true }).click();
  await expect(again.getByText(/^Do not disturb until /)).toBeVisible();
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Do not disturb until .+, 📅 In a meeting$/)).toHaveAttribute("data-presence", "dnd", { timeout: LIVE_WITHIN });
  });
  await again.getByRole("button", { name: "End do not disturb" }).click();
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Active, 📅 In a meeting$/)).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Set yourself as away, then back; then clear the status.
  const away = again.getByRole("switch", { name: "Set yourself as away" });
  await again.getByText("Set yourself as away", { exact: true }).click();
  await expect(away).toBeChecked();
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Away, 📅 In a meeting$/)).toHaveAttribute("data-presence", "away", { timeout: LIVE_WITHIN });
  });
  await again.getByText("Set yourself as away", { exact: true }).click();
  await expect(away).not.toBeChecked();
  await again.getByRole("button", { name: "Clear status: 📅 In a meeting" }).click();
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Active$/)).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(members(olu.page).getByText("📅 In a meeting")).toHaveCount(0);
  });

  // Maya leaves: the beacon marks her away (FR-30).
  await maya.page.goto("about:blank");
  await expectLive(olu.page, async () => {
    await expect(dotFor(olu.page, /^Maya, Away$/)).toBeVisible({ timeout: PRESENCE_WITHIN });
  });

  await maya.context.close();
  await olu.context.close();
});

test("the status menu works at phone width", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  await maya.page.setViewportSize(PHONE);
  await maya.page.goto(`/workspace/${workspace.id}/members`);
  await maya.page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = maya.page.locator("#mobile-workspace-navigation");
  await drawer.locator("summary", { hasText: "account menu" }).click();
  const menu = drawer.getByRole("region", { name: "Status and availability" });
  await menu.getByRole("button", { name: "Set a status" }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Set a status" });
  await dialog.getByRole("textbox", { name: "Status", exact: true }).fill("Working from home");
  await dialog.getByRole("button", { name: "Use 🏠" }).click();
  await dialog.getByRole("button", { name: "Save status" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(members(maya.page).getByText("🏠 Working from home")).toBeVisible({ timeout: LIVE_WITHIN });
  // No sideways scrolling at phone width.
  expect(await maya.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  await maya.context.close();
});
