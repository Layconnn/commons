import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Verified pages, row 10 (H4 TDD, test plan; FRD F13, FR-59 to FR-62, FR-72,
// NFR-5): Ada has a page whose verification ran out in "Needs you" and
// verifies it again from Home; on a page, Ada verifies it and later removes
// the verification while Sam has it open at tablet width and sees the badge
// change without a reload. Sam (a member, not the owner) has no Verify menu
// and cannot open Ada's private page. The due notification and the time-zone
// rules are covered by page-verify.integration.test.mjs.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const TABLET = { width: 820, height: 1180 };
const DAY = 24 * 60 * 60 * 1000;
const todayUtc = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

// Until the pages row ships page.get, the page view says pages are on their way.
async function pageViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Pages are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("verified pages: verify again from Needs you, verify and remove on the page, live for another member; private pages stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const base = { workspaceId: workspace.id, createdById: ada.id, createdByLabel: "Ada", ownerId: ada.id };

  const stale = await prisma.page.create({
    data: { ...base, position: "a0", title: "Stale guide", verifiedAt: new Date(Date.now() - 90 * DAY), verifiedById: ada.id, verifiedByLabel: "Ada", verifiedUntil: new Date(todayUtc().getTime() - DAY) },
  });
  const runbook = await prisma.page.create({ data: { ...base, position: "a1", title: "Deploy runbook" } });
  const secret = await prisma.page.create({ data: { ...base, position: "a2", title: "Salary notes", access: "PRIVATE" } });

  // Needs you (FR-60): the page Ada owns that ran out, verified again from Home (FR-62).
  await ada.page.goto("/workspace");
  const needs = ada.page.getByRole("list", { name: "Needs you" });
  await expect(needs.getByText("Verification ran out on", { exact: false })).toBeVisible({ timeout: 15_000 });
  await needs.getByRole("button", { name: "Verify again: Stale guide", exact: true }).click();
  await ada.page.getByRole("menuitem", { name: "For 90 days", exact: true }).click();
  await expect(needs.getByRole("button", { name: "Verify again: Stale guide", exact: true })).toHaveCount(0, { timeout: LIVE_WITHIN });
  const reverified = await prisma.page.findUniqueOrThrow({ where: { id: stale.id } });
  expect(reverified.verifiedUntil!.getTime()).toBeGreaterThan(Date.now() + 80 * DAY);

  // The page view needs the pages row (page.get).
  const path = `/workspace/${workspace.id}/pages/${runbook.id}`;
  await sam.page.setViewportSize(TABLET);
  await sam.page.goto(path);
  test.skip(!(await pageViewReady(sam.page)), "The page view arrives with the pages row (page.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await expect(ada.page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(ada.page);

  // Sam is a member, not the owner: no Verify menu (FR-59).
  await expect(sam.page.getByRole("button", { name: /^Verify/ })).toHaveCount(0);

  // Ada verifies for 30 days; the badge shows for both, Sam's without a reload.
  await ada.page.getByRole("button", { name: /^Verify/ }).click();
  await ada.page.getByRole("menuitem", { name: "Verify for 30 days", exact: true }).click();
  await expect(ada.page.getByText(/^Verified by Ada · until /)).toBeVisible({ timeout: LIVE_WITHIN });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText(/^Verified by Ada · until /)).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await noSideScroll(sam.page)).toBe(true);

  // Ada removes it (FR-62); Sam's badge goes.
  await ada.page.getByRole("button", { name: /^Verification/ }).click();
  await ada.page.getByRole("menuitem", { name: "Remove verification", exact: true }).click();
  await expect(ada.page.getByText(/^Verified by Ada · until /)).toHaveCount(0, { timeout: LIVE_WITHIN });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText(/^Verified by Ada · until /)).toHaveCount(0, { timeout: LIVE_WITHIN });
  });

  // A page whose verification ran out reads Needs review to everyone (FR-60).
  await prisma.page.update({ where: { id: runbook.id }, data: { verifiedAt: new Date(Date.now() - 40 * DAY), verifiedById: ada.id, verifiedByLabel: "Ada", verifiedUntil: new Date(todayUtc().getTime() - DAY) } });
  await sam.page.reload();
  await expect(sam.page.getByText("Needs review", { exact: true })).toBeVisible({ timeout: 15_000 });

  // Ada's private page: Sam cannot open it.
  await sam.page.goto(`/workspace/${workspace.id}/pages/${secret.id}`);
  await expect(sam.page.getByText("Page not found")).toBeVisible({ timeout: 15_000 });
});
