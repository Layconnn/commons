import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Cycles, row 6 (H5 TDD, test plan; FRD F10, F11, FR-38 to FR-46, NFR-5):
// Olu (an owner) turns cycles on in workspace settings and Sam, a member
// with the overview open, sees the current cycle and the next two appear
// without a reload. When the cycle's end passes, the work sweep (called
// through its route with the run secret, as the workflow does) completes it,
// carries the open task over and starts the next; Sam's overview follows,
// live, and the frozen report shows the numbers. The overview fits a phone.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

// The sweep through its route with the run secret CI sets (the TDD's test plan).
async function runSweep(page: Page): Promise<boolean> {
  const secret = process.env.DIGEST_RUN_SECRET;
  if (!secret) return false;
  const response = await page.request.post("/api/work/sweep", { headers: { authorization: `Bearer ${secret}` } });
  expect(response.status()).toBe(200);
  return true;
}

test("cycles: turned on in settings, live on the overview, completed by the sweep with roll-over and a report", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(olu, sam);
  const prisma = await db();
  const overview = `/workspace/${workspace.id}/cycles`;

  // Sam keeps the overview open; cycles are off.
  await sam.page.goto(overview);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Cycles" })).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByText("Cycles are off. A manager can turn them on in workspace settings.")).toBeVisible();
  await expect(sam.page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Cycles", exact: true })).toHaveAttribute("aria-current", "page");
  await waitUntilLive(sam.page);

  // Members see the settings read-only.
  const samSettings = await sam.context.newPage();
  await samSettings.goto(`/workspace/${workspace.id}/settings`);
  await expect(samSettings.getByRole("heading", { name: "Cycles", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(samSettings.getByRole("switch", { name: "Cycles" })).toHaveCount(0);
  await samSettings.close();

  // Olu turns them on: a week from Monday, UTC, with roll-over.
  await olu.page.goto(`/workspace/${workspace.id}/settings`);
  const toggle = olu.page.getByRole("switch", { name: "Cycles" });
  await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 15_000 });
  await toggle.click();
  await olu.page.getByRole("combobox", { name: "Length", exact: true }).selectOption("1");
  await olu.page.getByRole("combobox", { name: "Start day", exact: true }).selectOption("1");
  await olu.page.getByRole("combobox", { name: "Time zone", exact: true }).selectOption("UTC");
  await expect(olu.page.getByRole("checkbox", { name: /Move unfinished tasks to the next cycle/ })).toBeChecked();
  await olu.page.getByRole("button", { name: "Turn on cycles", exact: true }).click();
  await expect(olu.page.getByRole("status").filter({ hasText: "Cycles are on." })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // Sam's overview shows the current cycle and two upcoming, without a reload.
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("heading", { level: 2, name: "Cycle 1" })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(sam.page.getByRole("table", { name: "Upcoming cycles" }).getByRole("rowheader")).toHaveCount(2);
  await expect(sam.page.getByText("No completed cycles yet.", { exact: false })).toBeVisible();

  // Two tasks in cycle 1: one done, one still open (seeded; row 2 builds the form).
  const [c1, c2] = await prisma.cycle.findMany({ where: { workspaceId: workspace.id }, orderBy: { number: "asc" } });
  const now = new Date();
  // Done inside the cycle's dates (it began on Monday).
  const doneAt = new Date(c1!.startsAt.getTime() + 60_000);
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "CYC" } });
  await prisma.task.createMany({
    data: [
      { workspaceId: workspace.id, number: 1, title: "Write the migration guide", position: "a0", createdById: olu.id, createdByLabel: "Olu", cycleId: c1!.id, addedToCycleAt: now, status: "DONE", completedAt: doneAt, assigneeId: sam.id },
      { workspaceId: workspace.id, number: 2, title: "Benchmark the search index", position: "a1", createdById: olu.id, createdByLabel: "Olu", cycleId: c1!.id, addedToCycleAt: now, status: "IN_PROGRESS", startedAt: now, assigneeId: sam.id },
    ],
  });

  // The cycle page lists them; the report is live while the cycle runs.
  const cyclePage = await sam.context.newPage();
  await cyclePage.goto(`${overview}/1`);
  const tasks = cyclePage.getByRole("table", { name: "Tasks in this cycle" });
  await expect(tasks.getByRole("link", { name: "Write the migration guide", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(tasks.getByRole("link", { name: "Benchmark the search index", exact: true })).toHaveAttribute("href", `/workspace/${workspace.id}/tasks/CYC-2`);
  await cyclePage.close();

  if (!(await runSweep(olu.page))) return;

  // Cycle 1's end passes: the sweep completes it, carries the open task over and starts cycle 2.
  const past = new Date(Date.now() - 1_000);
  await prisma.cycle.update({ where: { id: c1!.id }, data: { endsAt: past } });
  await prisma.cycle.update({ where: { id: c2!.id }, data: { startsAt: past } });
  await runSweep(olu.page);
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("heading", { level: 2, name: "Cycle 2" })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const completed = sam.page.getByRole("table", { name: "Completed cycles" });
  await expect(completed.getByRole("row", { name: /Cycle 1/ })).toContainText("1 / 2");
  const carried = await prisma.task.findFirstOrThrow({ where: { workspaceId: workspace.id, number: 2 } });
  expect(carried.cycleId).toBe(c2!.id);

  // The frozen report.
  await sam.page.getByRole("link", { name: "Cycle 1", exact: true }).first().click();
  await expect(sam.page.getByRole("heading", { level: 1, name: "Cycle 1" })).toBeVisible({ timeout: 15_000 });
  await sam.page.getByRole("button", { name: "Report", exact: true }).click();
  await expect(sam.page).toHaveURL(/\?view=report$/);
  const totals = sam.page.getByRole("region", { name: "Tasks", exact: true });
  await expect(totals.getByText("Carried over").locator("xpath=following-sibling::dd[1]")).toHaveText("1", { timeout: 15_000 });
  await expect(totals.getByText("Completed", { exact: true }).locator("xpath=following-sibling::dd[1]")).toHaveText("1");
  await expect(sam.page.getByText("This report was frozen when the cycle completed.", { exact: false })).toBeVisible();
  await expect(sam.page.getByRole("region", { name: "Decision throughput" })).toBeVisible();
  await expect(sam.page.getByRole("region", { name: "Tasks per person" }).getByRole("row", { name: /Sam/ })).toContainText("21");

  // The overview fits a phone.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(overview);
  await expect(sam.page.getByRole("heading", { level: 2, name: "Cycle 2" })).toBeVisible({ timeout: 15_000 });
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
