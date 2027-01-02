import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Data controls, row 11 (H7 TDD, test plan; FRD F11, FR-70, FR-71, FR-74,
// FR-76, NFR-6): Olu (the owner) shortens message retention and the notice
// appears on Amy's (an admin's) open settings page without a reload; she
// starts an export, the sweep builds it, and the download appears in both
// browsers. When the notice has passed, the sweep's run removes the old
// message from Sam's open channel.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 8_000;
const PHONE = { width: 390, height: 844 };
const DAY = 24 * 60 * 60 * 1000;
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// The sweep through its route, as the scheduled workflow calls it.
async function runSweep(page: Page) {
  const secret = process.env.DIGEST_RUN_SECRET!;
  for (let call = 0; call < 4; call += 1) {
    const response = await page.request.post("/api/enterprise/sweep", { headers: { authorization: `Bearer ${secret}` }, timeout: 60_000 });
    expect(response.status()).toBe(200);
    if ((await response.json()).done) return;
  }
}

test("data: a shorter retention warns other managers live, and an export is built and downloaded", async ({ browser }) => {
  test.skip(!process.env.DIGEST_RUN_SECRET || !process.env.FILES_LOCAL_DIR, "DIGEST_RUN_SECRET and FILES_LOCAL_DIR are not set");
  const olu = await signUp(browser, "Olu");
  const amy = await signUp(browser, "Amy");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(olu, amy, sam);
  const prisma = await db();
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: amy.id } }, data: { role: "ADMIN" } });
  await prisma.capabilityPolicy.create({ data: { workspaceId: workspace.id, capability: "EXPORT_WORKSPACE", lowestRole: "ADMIN" } });
  const channel = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name: "plans", createdByLabel: "Olu", memberCount: 2 } });
  await prisma.conversationMember.createMany({ data: [olu, sam].map((member) => ({ conversationId: channel.id, workspaceId: workspace.id, userId: member.id })) });
  const say = (body: string, daysAgo: number) => prisma.message.create({ data: { workspaceId: workspace.id, conversationId: channel.id, authorId: olu.id, authorLabel: "Olu", body, createdAt: new Date(Date.now() - daysAgo * DAY) } });
  await say("The plan from last spring", 200);
  const recent = await say("The plan for this week", 1);
  await prisma.conversation.update({ where: { id: channel.id }, data: { lastMessageAt: recent.createdAt } });
  const dataPath = `/workspace/${workspace.id}/settings/data`;

  // A member has no Data page.
  await sam.page.goto(dataPath);
  await expect(sam.page.getByText("You don't have access to this page.")).toBeVisible({ timeout: 15_000 });

  // Amy keeps the workspace's settings open.
  await amy.page.goto(`/workspace/${workspace.id}/settings`);
  await expect(amy.page.getByRole("link", { name: "Data", exact: true })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(amy.page);
  const warning = (page: Page) => page.getByText(/^Messages older than 90 days will be deleted from/);
  await expect(warning(amy.page)).toHaveCount(0);

  await olu.page.goto(dataPath);
  await expect(olu.page.getByRole("heading", { level: 1, name: "Data", exact: true })).toBeVisible({ timeout: 15_000 });
  await olu.page.getByRole("combobox", { name: "Keep messages", exact: true }).selectOption("90");
  await olu.page.getByRole("button", { name: "Save message retention", exact: true }).click();
  const dialog = olu.page.getByRole("dialog", { name: "Keep messages for 90 days?" });
  await expectLive(amy.page, async () => {
    await dialog.getByRole("button", { name: "Change retention", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(warning(olu.page)).toBeVisible();
    await expect(warning(amy.page)).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Amy may export, and only the owner changes the periods.
  await amy.page.getByRole("link", { name: "Data", exact: true }).click();
  await expect(amy.page.getByText("Only the workspace owner can change these.")).toBeVisible({ timeout: 15_000 });
  await expect(amy.page.getByRole("combobox", { name: "Keep messages" })).toHaveCount(0);
  await amy.page.getByRole("button", { name: "Start export", exact: true }).click();
  await expect(amy.page.getByText("Preparing your export. We'll notify you when it's ready.")).toBeVisible();
  const exports = (page: Page) => page.getByRole("table", { name: "Exports", exact: true });
  await expect(exports(olu.page).getByRole("row")).toHaveCount(2, { timeout: LIVE_WITHIN });
  await exports(olu.page).getByRole("button", { name: /^View details/ }).click();
  await expect(olu.page.getByRole("dialog").getByText("Amy", { exact: true })).toBeVisible();
  await olu.page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();

  await expectLive(amy.page, async () => {
    await runSweep(olu.page);
    for (const page of [olu.page, amy.page]) await expect(exports(page).getByRole("link", { name: /^Download: Export from/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const [download] = await Promise.all([amy.page.waitForEvent("download"), exports(amy.page).getByRole("link", { name: /^Download: Export from/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const files = unzipSync(new Uint8Array(await readFile(await download.path())));
  expect(Object.keys(files)).toEqual(expect.arrayContaining(["README.md", "workspace.json", "decisions/decisions.csv", "channels/plans.jsonl", "audit.csv"]));
  expect(strFromU8(files["channels/plans.jsonl"]!)).toContain("The plan from last spring");

  // The notice has passed: the run clears the old message from an open channel.
  await sam.page.goto(`/workspace/${workspace.id}/c/${channel.id}`);
  await expect(sam.page.getByText("The plan from last spring")).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);
  await prisma.workspace.update({ where: { id: workspace.id }, data: { retentionStartsAt: new Date(Date.now() - 1_000) } });
  await expectLive(sam.page, async () => {
    await runSweep(olu.page);
    await expect(sam.page.getByText("The plan from last spring")).toHaveCount(0, { timeout: LIVE_WITHIN });
    await expect(sam.page.getByText("The plan for this week")).toBeVisible();
  });
  await expect(warning(olu.page)).toHaveCount(0, { timeout: LIVE_WITHIN });

  // On a phone everything fits.
  await olu.page.setViewportSize(PHONE);
  await expect(olu.page.getByRole("button", { name: "Start export", exact: true })).toBeVisible();
  expect(await noPageScroll(olu.page)).toBe(true);

  for (const member of [olu, amy, sam]) await member.context.close();
});
