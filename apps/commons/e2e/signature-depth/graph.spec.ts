import path from "node:path";
import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Signature depth, row 6 (H2 FRD, F10, FR-29 to FR-32, FR-43, NFR-4, NFR-5):
// a steward links two decisions and the other side shows it live; the graph
// draws them, opens a decision from the keyboard, has a List tab, updates
// live when a link is removed, fits a phone and passes axe in light and dark.
test.setTimeout(150_000);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");

test.afterEach(clearNotificationBacklog);

async function seed(maya: Member, sam: Member) {
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Where do records live?", body: "Storage for the decision log." } });
  const decision = (question: string, status: "PROPOSED" | "DECIDED" = "PROPOSED") => prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id, question, status, idempotencyKey: `graph-${randomUUID()}`,
      ...(status === "DECIDED" ? { decidedAt: new Date() } : {}),
    },
  });
  const replicas = await decision("Add read replicas");
  const postgres = await decision("Use PostgreSQL for records", "DECIDED");
  return { workspace, replicas, postgres };
}

async function axe(page: Page) {
  await page.addScriptTag({ path: axeSource });
  return page.evaluate(async () => {
    // Text still fading in has too little contrast.
    await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined)));
    type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> };
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id} (${violation.impact}) ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
}

test("a steward links two decisions; the other side and the graph update live", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const { workspace, replicas, postgres } = await seed(maya, sam);

  // Sam reads the decision that will be depended on.
  await sam.page.goto(`/workspace/${workspace.id}/decisions/${postgres.id}`);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { name: "Related decisions", exact: true })).toBeVisible();
  // Sam is a member, not a steward: no link control.
  await expect(sam.page.getByRole("button", { name: "Link a decision" })).toHaveCount(0);

  await maya.page.goto(`/workspace/${workspace.id}/decisions/${replicas.id}`);
  await maya.page.getByRole("button", { name: "Link a decision" }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Link a decision" });
  await dialog.getByRole("radio", { name: "Depends on" }).check();
  await dialog.getByLabel("Which decision?").fill("PostgreSQL");
  await dialog.getByRole("radio", { name: /Use PostgreSQL for records/ }).check();
  await expect(dialog.getByText("This decision depends on")).toBeVisible();
  await dialog.getByRole("button", { name: "Link decision" }).click();
  await expect(dialog).toBeHidden();
  await expect(maya.page.getByRole("list", { name: "Depends on" }).getByRole("link", { name: "Use PostgreSQL for records" })).toBeVisible();

  // The other side reads "Needed by", without a reload (FR-29, FR-43).
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("list", { name: "Needed by" }).getByRole("link", { name: "Add read replicas" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // A loop is refused with the reason.
  await maya.page.goto(`/workspace/${workspace.id}/decisions/${postgres.id}`);
  await maya.page.getByRole("button", { name: "Link a decision" }).click();
  const again = maya.page.getByRole("dialog", { name: "Link a decision" });
  await again.getByRole("radio", { name: "Depends on" }).check();
  await again.getByLabel("Which decision?").fill("replicas");
  await again.getByRole("radio", { name: /Add read replicas/ }).check();
  await again.getByRole("button", { name: "Link decision" }).click();
  await expect(again.locator("p[role=alert]")).toContainText("That would make a loop: “Add read replicas” already depends on this decision.");
  await again.getByRole("button", { name: "Cancel" }).click();

  // The graph: both decisions as keyboard links with their status in words.
  await sam.page.goto(`/workspace/${workspace.id}/decisions/graph`);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Decision graph" })).toBeVisible();
  await expect(sam.page.getByText("1 link", { exact: true })).toBeVisible();
  const node = sam.page.getByRole("link", { name: "Use PostgreSQL for records, Decided" });
  await expect(node).toBeVisible();
  await expect(sam.page.getByRole("link", { name: "Add read replicas, Proposal" })).toBeVisible();

  // The List tab has the same link as a table (FR-32).
  await sam.page.getByRole("tab", { name: "List" }).click();
  const row = sam.page.getByRole("table").getByRole("row").nth(1);
  await expect(row).toContainText("Add read replicas");
  await expect(row).toContainText("depends on");
  await expect(row).toContainText("Use PostgreSQL for records");
  await sam.page.getByRole("tab", { name: "Graph" }).click();

  // Maya removes the link; Sam's graph follows without a reload (FR-30).
  await maya.page.goto(`/workspace/${workspace.id}/decisions/${replicas.id}`);
  await maya.page.getByRole("button", { name: "Remove link: Depends on Use PostgreSQL for records" }).click();
  await expect(maya.page.getByRole("list", { name: "Depends on" })).toHaveCount(0);
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("0 links", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(sam.page.getByText("No links yet. Link a decision from its page to see how your reasoning connects.")).toBeVisible();
  });

  // Tab to a node and press Enter to open it (FR-32).
  await node.focus();
  await sam.page.keyboard.press("Enter");
  await expect(sam.page).toHaveURL(new RegExp(`/decisions/${postgres.id}$`));
});

test("the graph filters by type and status in the address, fits a phone and passes axe in light and dark", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const { workspace, replicas, postgres } = await seed(maya, sam);
  const prisma = await db();
  await prisma.decisionLink.create({ data: { workspaceId: workspace.id, fromId: replicas.id, toId: postgres.id, type: "DEPENDS_ON", createdById: maya.id, createdByLabel: "Maya" } });

  const page = sam.page;
  await page.goto(`/workspace/${workspace.id}/decisions/graph`);
  await page.getByLabel("Status").selectOption("DECIDED");
  await expect(page).toHaveURL(/\?status=DECIDED$/);
  await expect(page.getByRole("link", { name: "Use PostgreSQL for records, Decided" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add read replicas, Proposal" })).toHaveCount(0);
  // The filter survives a reload (FR-34).
  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("DECIDED");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("link", { name: "Add read replicas, Proposal" })).toBeVisible();

  // Phone width: no sideways page scroll, zoom buttons work (NFR-5).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { level: 1, name: "Decision graph" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });

  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const tab of ["Graph", "List"]) {
      await page.goto(`/workspace/${workspace.id}/decisions/graph`);
      await expect(page.getByRole("link", { name: "Add read replicas, Proposal" })).toBeVisible();
      await page.getByRole("tab", { name: tab }).click();
      problems.push(...(await axe(page)).map((problem) => `${colorScheme} ${tab}: ${problem}`));
    }
    await page.goto(`/workspace/${workspace.id}/decisions/${replicas.id}`);
    await expect(page.getByRole("list", { name: "Depends on" })).toBeVisible();
    problems.push(...(await axe(page)).map((problem) => `${colorScheme} record links: ${problem}`));
  }
  expect(problems, problems.join("\n")).toEqual([]);
});
