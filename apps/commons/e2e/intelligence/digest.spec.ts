import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";

// Smart digest, row 7 (H6 TDD, test plan; FRD F2.1, F9, FR-4, FR-43 to
// FR-46): a workspace with AI on and a busy day. The digest run (through its
// route with the run secret, as the workflow calls it) prepares the shared
// brief with the fake model; Maya's preview of today's digest opens with
// "In brief" and links. She turns "AI summary in my daily digest" off on
// one device and her other device's switch follows without a reload; the
// preview no longer has "In brief". The settings fit a phone.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };
const DIGEST_SETTINGS = "/settings/notifications/digest";
const SWITCH = "AI summary in my daily digest";

async function runDigest(page: Page): Promise<boolean> {
  const secret = process.env.DIGEST_RUN_SECRET;
  if (!secret) return false;
  const response = await page.request.post("/api/digest/run", { headers: { authorization: `Bearer ${secret}` }, timeout: 90_000 });
  expect(response.status()).toBe(200);
  return true;
}

test("smart digest: the workspace brief opens the digest, and the switch follows live on another device", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(olu, maya);
  const prisma = await db();

  // AI on with the server's current (free) terms, and three discussions Olu
  // started in the last hour, with the events the discussion service writes.
  await prisma.workspace.update({ where: { id: workspace.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: olu.id, aiChangedAt: new Date() } });
  const titles = ["Search on Postgres", "Pricing for the free plan", "Hiring a designer"];
  for (const [index, title] of titles.entries()) {
    const at = new Date(Date.now() - (index + 1) * 5 * 60_000);
    const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: olu.id, title, body: `Notes on ${title.toLowerCase()}.`, createdAt: at } });
    await prisma.activityEvent.create({ data: { workspaceId: workspace.id, actorUserId: olu.id, actorLabel: "Olu", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: discussion.id, createdAt: at, summary: {} } });
  }
  test.skip(!(await runDigest(olu.page)), "DIGEST_RUN_SECRET is not set");
  await expect.poll(() => prisma.aiCache.count({ where: { workspaceId: workspace.id, feature: "DIGEST" } })).toBe(1);

  // Maya on two devices, both on the digest settings.
  const other = await signInAgain(browser, maya);
  await other.page.goto(DIGEST_SETTINGS);
  await expect(other.page.getByRole("switch", { name: SWITCH, exact: true })).toBeChecked({ timeout: 15_000 });
  await waitUntilLive(other.page);

  await maya.page.goto(DIGEST_SETTINGS);
  const toggle = maya.page.getByRole("switch", { name: SWITCH, exact: true });
  await expect(toggle).toBeChecked({ timeout: 15_000 });

  // The preview opens with In brief, each sentence linking what it cites.
  await maya.page.getByRole("button", { name: "Preview today's digest", exact: true }).click();
  const email = maya.page.frameLocator("iframe[title=\"Preview of today's digest email\"]");
  await expect(email.getByText("In brief", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(email.getByText(workspace.name, { exact: true }).first()).toBeVisible();
  await expect(email.getByRole("link", { name: "Discussion", exact: true }).first()).toHaveAttribute("href", new RegExp(`/workspace/${workspace.id}/discussions/`));

  // Off on this device (the switch's visible label): the other device follows, live.
  await maya.page.getByText(SWITCH, { exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await expectLive(other.page, async () => {
    await expect(other.page.getByRole("switch", { name: SWITCH, exact: true })).not.toBeChecked({ timeout: LIVE_WITHIN });
  });
  await expect.poll(async () => (await prisma.userPreference.findUnique({ where: { userId: maya.id } }))?.aiDigest).toBe(false);

  // The preview follows too: the rest of the digest, without In brief.
  await maya.page.getByRole("button", { name: "Refresh preview", exact: true }).click();
  await expect(email.getByText("In your workspaces", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(email.getByText("In brief", { exact: true })).toHaveCount(0);

  // On a phone: the switch is reachable and nothing scrolls sideways.
  await other.page.setViewportSize(PHONE);
  await expect(other.page.getByRole("switch", { name: SWITCH, exact: true })).toBeAttached();
  await expect(other.page.getByText(SWITCH, { exact: true })).toBeVisible();
  expect(await other.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await other.context.close();
});
