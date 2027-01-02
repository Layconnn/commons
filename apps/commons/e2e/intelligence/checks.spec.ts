import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Decision checks, row 6 (H6 TDD, test plan; FRD F6 to F8, FR-36 to FR-42,
// FR-46, NFR-6): Sam proposes a decision that contradicts Ada's; Similar
// decisions show while he types, the check runs with the fake model
// (AI_FAKE_MODEL=1, playwright.config.ts), and the dialog links the two as
// conflicting. Ada's open record of her decision shows the link without a
// reload, and when Sam dismisses the verdict her view of the new record's
// Checks panel follows live. With AI off, only Similar decisions show and
// proposing never stops for a dialog. The conflict notification itself is
// covered by decision-check.integration.test.mjs (no notification worker
// runs here). Data is seeded straight into the e2e database, as the other
// live specs do.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function seed(owner: Member, workspaceId: string, { ai, outcome }: { ai: boolean; outcome: string }) {
  const prisma = await db();
  if (ai) await prisma.workspace.update({ where: { id: workspaceId }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: owner.id, aiChangedAt: new Date() } });
  const discussion = await prisma.discussion.create({ data: { workspaceId, authorId: owner.id, title: "Workspace search", body: "How should workspace search work?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId, sourceWorkspaceId: workspaceId, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: owner.id, createdByLabel: owner.name, ownerId: owner.id, question: "Which engine should power workspace search?",
      outcome, rationale: "Elasticsearch ranks workspace search results well.", status: "DECIDED", decidedAt: new Date(), version: 2,
      idempotencyKey: `checks-${randomUUID()}`,
    },
  });
  return { discussion, decision };
}

async function fillProposal(page: Page, workspaceId: string, discussionId: string) {
  await page.goto(`/workspace/${workspaceId}/discussions/${discussionId}`);
  await page.getByRole("button", { name: "Propose decision" }).click();
  const form = page.locator("#decision-proposal-form");
  await form.getByLabel("Decision question").fill("Should workspace search use Postgres full-text search?");
  await form.getByLabel("Proposed outcome").fill("Use Postgres full-text search for workspace search.");
  await form.getByLabel("Why", { exact: true }).fill("One database to run for workspace search.");
  return form;
}

test("a contradicting proposal is linked from the check dialog, and the other member's records follow live", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const { discussion, decision } = await seed(ada, workspace.id, { ai: true, outcome: "Run Elasticsearch for workspace search. __ai_contradicts__" });

  // Ada keeps her decision open; it has no links yet.
  await ada.page.goto(`/workspace/${workspace.id}/decisions/${decision.id}`);
  await waitUntilLive(ada.page);
  await expect(ada.page.getByRole("heading", { level: 1, name: decision.question })).toBeVisible({ timeout: 15_000 });

  // Sam writes on a phone: Similar decisions appear under the question (FR-36).
  await sam.page.setViewportSize(PHONE);
  const form = await fillProposal(sam.page, workspace.id, discussion.id);
  const similar = form.getByRole("region", { name: "Similar decisions" });
  await expect(similar.getByRole("link", { name: new RegExp(decision.question.replace("?", "\\?")) })).toBeVisible({ timeout: 10_000 });
  await expect(similar.getByRole("link", { name: new RegExp(decision.question.replace("?", "\\?")) })).toHaveAttribute("target", "_blank");

  // Propose: the check finds the contradiction and stops for the dialog (FR-37 to FR-39).
  await form.getByRole("button", { name: "Save proposal" }).click();
  // Named by the decision's number (the database numbers decisions per workspace).
  const dialog = sam.page.getByRole("dialog", { name: /^This may contradict / });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("Possible contradiction")).toBeVisible();
  await expect(dialog.getByText(/This proposal:/)).toBeVisible();
  await expect(dialog.getByText(/by Ada/)).toBeVisible();
  expect(await noHorizontalScroll(sam.page)).toBe(true);
  await dialog.getByRole("button", { name: "Link as conflicts with and propose", exact: true }).click();
  await expect(sam.page).toHaveURL(/\/decisions\/[a-z0-9]+$/, { timeout: 20_000 });
  const proposalPath = new URL(sam.page.url()).pathname;

  // The new record's Checks panel shows the stored verdict (FR-40).
  const samChecks = sam.page.getByRole("region", { name: "Checks" });
  await expect(samChecks.getByTestId("checks-summary")).toHaveText(/Checked against 1 decision/, { timeout: 15_000 });
  await expect(samChecks.getByText("Possible contradiction")).toBeVisible();
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // Ada's record of her decision shows the conflict link without a reload (decision.linked).
  await expectLive(ada.page, async () => {
    await expect(ada.page.getByRole("region", { name: /^Related decisions/ }).getByRole("link", { name: "Should workspace search use Postgres full-text search?" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada opens the new record; Sam (its creator) dismisses the verdict and her panel follows (decision.checked).
  await ada.page.goto(proposalPath);
  await waitUntilLive(ada.page);
  const adaChecks = ada.page.getByRole("region", { name: "Checks" });
  await expect(adaChecks.getByText("Possible contradiction")).toBeVisible({ timeout: 15_000 });
  await samChecks.getByRole("button", { name: `Dismiss the check against ${decision.question}` }).click();
  await expect(samChecks.getByRole("button", { name: "1 dismissed" })).toBeVisible();
  await expectLive(ada.page, async () => {
    await expect(adaChecks.getByRole("button", { name: "1 dismissed" })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(adaChecks.getByText("Possible contradiction")).toHaveCount(0);
  });

  const prisma = await db();
  const created = await prisma.decision.findFirstOrThrow({ where: { workspaceId: workspace.id, question: "Should workspace search use Postgres full-text search?" } });
  expect(await prisma.decisionLink.count({ where: { fromId: created.id, toId: decision.id, type: "CONFLICTS_WITH" } })).toBe(1);
  await ada.context.close();
  await sam.context.close();
});

test("without AI, Similar decisions still show and proposing never stops for a check (FR-42)", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const { discussion, decision } = await seed(ada, workspace.id, { ai: false, outcome: "Run Elasticsearch for workspace search. __ai_contradicts__" });

  const form = await fillProposal(sam.page, workspace.id, discussion.id);
  await expect(form.getByRole("region", { name: "Similar decisions" }).getByRole("link", { name: new RegExp(decision.question.replace("?", "\\?")) })).toBeVisible({ timeout: 10_000 });
  await form.getByRole("button", { name: "Save proposal" }).click();
  await expect(sam.page).toHaveURL(/\/decisions\/[a-z0-9]+$/, { timeout: 20_000 });
  await expect(sam.page.getByRole("dialog")).toHaveCount(0);
  // The record lists Similar decisions, and nothing is called a contradiction.
  const panel = sam.page.getByRole("region", { name: "Similar decisions" });
  await expect(panel.getByRole("link", { name: new RegExp(decision.question.replace("?", "\\?")) })).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByText(/Possible contradiction/)).toHaveCount(0);
  await expect(sam.page.getByRole("region", { name: "Checks" })).toHaveCount(0);
  await ada.context.close();
  await sam.context.close();
});
