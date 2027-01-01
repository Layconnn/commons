import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";

// Temporary: pictures for the design canvas. Removed in the next commit.
test.describe.configure({ retries: 0 });
test.setTimeout(240_000);
test.afterEach(clearNotificationBacklog);

async function shoot(page: Page, name: string) {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await motionSettled(page);
      await page.waitForTimeout(300);
      await page.screenshot({ path: test.info().outputPath(`shot-${name}-${size.width}x${size.height}-${colorScheme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("pictures", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const amy = await signUp(browser, "Amy");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(olu, amy, sam);
  const prisma = await db();
  await prisma.user.updateMany({ where: { id: { in: [olu.id, amy.id] } }, data: { totpSecret: "e2e", totpEnabledAt: new Date() } });
  await olu.page.goto(`/workspace/${workspace.id}/settings/two-step`);
  await olu.page.getByRole("button", { name: "Require two-step…" }).click({ timeout: 20_000 });
  await olu.page.getByRole("dialog").getByRole("button", { name: "Require two-step", exact: true }).click();
  await expect(olu.page.getByText("Required", { exact: true })).toBeVisible();
  await shoot(olu.page, "rule-on");
  await olu.page.goto(`/workspace/${workspace.id}/members`);
  await expect(olu.page.getByText("No two-step", { exact: true })).toBeVisible({ timeout: 20_000 });
  await shoot(olu.page, "members");
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await expect(sam.page.getByRole("heading", { level: 1, name: `${workspace.name} requires two-step sign-in` })).toBeVisible({ timeout: 20_000 });
  await shoot(sam.page, "gate");
  await sam.page.locator("summary").filter({ hasText: "Switch workspace" }).first().click();
  await expect(sam.page.getByText("Needs two-step", { exact: true }).first()).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await sam.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await sam.page.waitForTimeout(500);
    await sam.page.screenshot({ path: test.info().outputPath(`shot-switcher-1440x900-${colorScheme}.png`) });
  }
  await sam.page.keyboard.press("Escape");
  await sam.page.getByRole("button", { name: "Set up two-step" }).click();
  await sam.page.getByLabel("Setup key").waitFor({ timeout: 15_000 });
  await shoot(sam.page, "set-up");
  throw new Error("Temporary: the pictures are uploaded only when a job fails.");
});
