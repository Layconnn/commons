import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Signature depth (H2) row 2: a typed decision with template fields, an
// options matrix and badges, created from a discussion, then its details
// changed by a steward while another member watches the record live
// (FRD, F5 to F7, FR-13 to FR-22, FR-43; NFR-5 at phone width).
test.setTimeout(120_000);

const LIVE_WITHIN = 5_000;

test.afterEach(clearNotificationBacklog);

test("a typed decision with a matrix and details updates live for another member", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Background jobs", body: "Jobs time out under load." } });
  const question = `Which queue ${Date.now().toString(36)}?`;

  await test.step("propose an ADR with a matrix and badges", async () => {
    await maya.page.goto(`/workspace/${workspace.id}/discussions/${discussion.id}`);
    await maya.page.getByRole("button", { name: "Propose decision" }).click();
    const form = maya.page.locator("#decision-proposal-form");
    await form.getByLabel("Decision question").fill(question);
    await form.getByLabel("Why", { exact: true }).fill("Retries without a cron");
    await form.getByRole("radio", { name: /^ADR/ }).check({ force: true });
    await expect(form.locator("p[role=status]").filter({ hasText: "Fields not in" })).toHaveText("Fields not in ADR are kept until you close the form.");
    await form.getByLabel("Proposed outcome").fill("Use BullMQ on the existing Redis.");
    await form.getByRole("button", { name: "Save proposal" }).click();
    await expect(form.locator("p[role=alert]").filter({ hasText: "ADR decisions need context." })).toBeVisible();
    await form.getByLabel(/^Context/).fill("Jobs time out under load and retries are manual.");
    await form.getByRole("button", { name: "Add options matrix" }).click();
    await form.getByLabel("Criterion 1 name").fill("Cost");
    await form.getByLabel("Option 1 name").fill("BullMQ");
    await form.getByLabel("Option 2 name").fill("Vercel Queues");
    await form.getByLabel("Score for BullMQ on Cost").selectOption("5");
    await form.getByLabel("Confidence", { exact: true }).selectOption("HIGH");
    await form.getByRole("button", { name: "Save proposal" }).click();
    await expect(maya.page).toHaveURL(/\/decisions\/[a-z0-9]+$/, { timeout: 20_000 });
  });

  const decisionUrl = maya.page.url();

  await test.step("the record shows the type, its fields, the matrix and badges", async () => {
    const record = maya.page.locator("article");
    await expect(maya.page.getByRole("heading", { level: 1, name: question })).toBeVisible();
    await expect(record.getByRole("heading", { name: "Context", exact: true })).toBeVisible();
    await expect(record.getByRole("paragraph").filter({ hasText: "Jobs time out under load and retries are manual." })).toBeVisible();
    await expect(record.locator("header").getByText("High confidence")).toBeVisible();
    const matrix = record.getByRole("table");
    await expect(matrix.getByRole("row").nth(1)).toContainText("BullMQ");
    await expect(matrix.getByRole("row").nth(1)).toContainText("Chosen");
    // The list joins the record on wide screens; the record has the room below them.
    await maya.page.setViewportSize({ width: 1680, height: 900 });
    await expect(maya.page.getByRole("navigation", { name: "Decision list" }).getByRole("row").filter({ hasText: question })).toContainText("ADR");
  });

  await test.step("details changed by a steward appear live for another member, at phone width", async () => {
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await sam.page.goto(decisionUrl);
    await expect(sam.page.getByRole("heading", { level: 1, name: question })).toBeVisible();
    const details = sam.page.getByRole("region", { name: "Details", exact: true });
    await expect(details.getByRole("group", { name: "Owner" })).toContainText("Maya");
    // Sam is not a steward of Maya's proposal.
    await expect(details.getByRole("combobox")).toHaveCount(0);
    await waitUntilLive(sam.page);

    const mine = maya.page.getByRole("region", { name: "Details", exact: true });
    await mine.locator("#detail-reversibility-select").selectOption("ONE_WAY");
    await expectLive(sam.page, async () => {
      await expect(details.getByRole("group", { name: "Reversibility" })).toContainText("One-way door", { timeout: LIVE_WITHIN });
      await expect(sam.page.locator("article > header").getByText("One-way door")).toBeVisible({ timeout: LIVE_WITHIN });
    });

    const reasons = maya.page.getByRole("region", { name: "What it rests on", exact: true });
    await reasons.getByRole("button", { name: "Add a reason" }).click();
    await reasons.getByLabel("Assumption 1", { exact: true }).fill("Redis stays available");
    await reasons.getByRole("button", { name: "Save assumptions" }).click();
    await expectLive(sam.page, async () => {
      await expect(sam.page.getByRole("button", { name: "Redis stays available Marked as holding" })).toBeVisible({ timeout: LIVE_WITHIN });
    });

    const overflow = await sam.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  await test.step("the revision history names what changed", async () => {
    await expect(maya.page.getByText(/Changed: .*Assumptions/)).toBeVisible();
  });

  await maya.context.close();
  await sam.context.close();
});
