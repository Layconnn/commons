import path from "node:path";
import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";
import { motionSettled } from "../helpers/motion";

// Signature depth, row 7 (H2 TDD, Test plan; FRD F11, F12): decision health
// opens filtered lists, the timeline keeps its filters in the address, both
// work at phone width and pass axe in light and dark, and a change in one
// session updates health, the timeline and Home's card in another without a
// reload (FR-43).
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> };

async function seed(maya: Member, sam: Member) {
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Storage", body: "Where should records live?" } });
  const source = { workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya" };
  const yesterday = new Date(Date.now() - 86_400_000);
  const storage = await prisma.decision.create({
    data: {
      ...source, question: "Use PostgreSQL for records", outcome: "PostgreSQL.", type: "ADR", status: "DECIDED", decidedAt: new Date(),
      ownerId: maya.id, confidence: "HIGH", revisitAt: new Date(Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth(), yesterday.getUTCDate())),
      templateFields: { context: "Records need transactions." }, idempotencyKey: `e2e-${randomUUID()}`,
    },
  });
  const rfcs = await prisma.decision.create({
    data: { ...source, question: "Adopt RFCs for platform changes", type: "RFC", templateFields: { summary: "Write RFCs." }, idempotencyKey: `e2e-${randomUUID()}` },
  });
  return { workspace, storage, rfcs, base: `/workspace/${workspace.id}` };
}

async function audit(page: Page) {
  await page.addScriptTag({ path: axeSource });
  await motionSettled(page);
  return page.evaluate(async () => {
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id} (${violation.impact}) ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "the page must not scroll sideways").toBeLessThanOrEqual(1);
}

test("health opens filtered lists and the timeline keeps its filters in the address", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const { base } = await seed(maya, sam);
  const page = sam.page;

  await test.step("health shows the counts", async () => {
    await page.goto(`${base}/decisions/health`);
    await expect(page.getByRole("heading", { level: 1, name: "Decision health" })).toBeVisible();
    await expect(page.getByRole("row", { name: /^Overdue revisits/ })).toContainText("1");
    await expect(page.getByRole("row", { name: /^No owner/ })).toContainText("1");
    await expect(page.getByRole("row", { name: /^Failed assumptions/ })).toContainText("0");
    await expect(page.getByText("2 things to look at")).toBeVisible();
  });

  await test.step("a count opens its filtered list", async () => {
    await page.getByRole("link", { name: /^No owner/ }).click();
    await expect(page).toHaveURL(/\/decisions\?health=no-owner$/);
    const rail = page.getByRole("navigation", { name: "Decision list" });
    await expect(rail.getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toBeVisible();
    await expect(rail.getByRole("link", { name: "Use PostgreSQL for records", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Remove filter: No owner" }).click();
    await expect(page).toHaveURL(/\/decisions$/);
    await expect(rail.getByRole("link", { name: "Use PostgreSQL for records", exact: true })).toBeVisible();
  });

  await test.step("the timeline filters by type and keeps it on reload", async () => {
    await page.getByRole("navigation", { name: "Decision views" }).getByRole("link", { name: "Timeline" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Timeline" })).toBeVisible();
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: "Use PostgreSQL for records", exact: true })).toBeVisible();
    await expect(main.getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toBeVisible();
    await expect(main.getByRole("row", { name: /^Use PostgreSQL for records/ })).toContainText("High confidence");

    await page.getByLabel("Type", { exact: true }).selectOption("ADR");
    await expect(page).toHaveURL(/\/decisions\/timeline\?type=ADR$/);
    await expect(main.getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Type", { exact: true })).toHaveValue("ADR");
    await expect(main.getByRole("link", { name: "Use PostgreSQL for records", exact: true })).toBeVisible();
    await expect(main.getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toHaveCount(0);
  });

  await test.step("phone width and WCAG 2.2 AA in light and dark", async () => {
    const problems: string[] = [];
    for (const width of [390, 820]) {
      await page.setViewportSize({ width, height: 900 });
      for (const view of ["timeline", "health"]) {
        await page.goto(`${base}/decisions/${view}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await noSidewaysScroll(page);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const view of ["timeline", "health"]) {
        await page.goto(`${base}/decisions/${view}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
        for (const violation of await audit(page)) problems.push(`${colorScheme} ${view}: ${violation}`);
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
});

test("health, the timeline and Home's health card update live in another session", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const { base, storage, rfcs } = await seed(maya, sam);
  // Only the unowned proposal and the overdue revisit need attention.
  const prisma = await db();
  await prisma.decision.update({ where: { id: storage.id }, data: { revisitAt: null } });

  const health = sam.page;
  const timeline = await sam.context.newPage();
  const home = await sam.context.newPage();
  await health.goto(`${base}/decisions/health`);
  await timeline.goto(`${base}/decisions/timeline`);
  await home.goto("/workspace");
  await expect(health.getByRole("row", { name: /^No owner/ })).toContainText("1");
  await expect(timeline.getByRole("main").getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toBeVisible();
  const card = home.getByRole("article", { name: /^Live / });
  await expect(card.getByRole("link", { name: "1 decision with no owner" })).toBeVisible();
  await Promise.all([waitUntilLive(health), waitUntilLive(timeline), waitUntilLive(home)]);

  // Maya deletes the proposal nobody owns.
  await maya.page.goto(`${base}/decisions/${rfcs.id}`);
  await maya.page.getByRole("button", { name: "More actions" }).click();
  await maya.page.getByRole("menuitem", { name: "Delete proposal" }).click();
  await maya.page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(maya.page.getByRole("alertdialog")).toBeHidden();

  await expectLive(health, async () => {
    await expect(health.getByText("Everything is in order: no overdue revisits, waiting reviews or open questions.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expectLive(timeline, async () => {
    await expect(timeline.getByRole("main").getByRole("link", { name: "Adopt RFCs for platform changes", exact: true })).toHaveCount(0, { timeout: LIVE_WITHIN });
    await expect(timeline.getByRole("main").getByRole("link", { name: "Use PostgreSQL for records", exact: true })).toBeVisible();
  });
  await expectLive(home, async () => {
    await expect(home.getByRole("heading", { name: "Decision health" })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
});
