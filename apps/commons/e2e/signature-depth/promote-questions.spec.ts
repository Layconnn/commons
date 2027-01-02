import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Signature depth, row 3 (H2 TDD, Test plan; FRD F1, F2, FR-1 to FR-8,
// FR-43): ask, answer and reopen a question and promote a reply or a
// selection to a decision, with a second member's page updating live.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;

async function seed(browser: import("@playwright/test").Browser) {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Release plan", body: "When do we ship 2.0?" } });
  const question = await prisma.comment.create({
    data: { workspaceId: workspace.id, discussionId: discussion.id, authorId: sam.id, body: "Should we ship on Friday?\nWeekend support is thin.", createdAt: new Date(Date.now() - 60_000) },
  });
  await prisma.comment.create({
    data: { workspaceId: workspace.id, discussionId: discussion.id, authorId: maya.id, parentCommentId: question.id, depth: 1, body: "Ship on Tuesday instead." },
  });
  return { maya, sam, workspace, discussion, path: `/workspace/${workspace.id}/discussions/${discussion.id}` };
}

const strip = (page: Page) => page.getByRole("region", { name: /^Open questions/ });
const samsComment = (page: Page) => page.getByRole("article", { name: "Comment by Sam" });

async function openMenu(page: Page, author: string) {
  await page.getByRole("button", { name: `Actions for comment by ${author}`, exact: true }).click();
}

test("a question is asked, answered and reopened, live on the other member's page", async ({ browser }) => {
  const { maya, sam, path } = await seed(browser);
  await maya.page.goto(path);
  await waitUntilLive(maya.page);
  await expect(maya.page.getByRole("heading", { name: "Release plan" })).toBeVisible();
  await expect(strip(maya.page)).toHaveCount(0);

  // Sam marks his own comment as a question (FR-4).
  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  await openMenu(sam.page, "Sam");
  await sam.page.getByRole("menuitem", { name: "Mark as question" }).click();
  await expect(samsComment(sam.page).getByText("Question · Open")).toBeVisible();

  await expectLive(maya.page, async () => {
    await expect(strip(maya.page)).toHaveAccessibleName("Open questions · 1", { timeout: LIVE_WITHIN });
    await expect(strip(maya.page)).toContainText("Should we ship on Friday?");
    await expect(samsComment(maya.page).getByText("Question · Open")).toBeVisible();
  });

  // Maya, who started the discussion, marks her reply as the answer (FR-5).
  await samsComment(maya.page).getByRole("button", { name: /replies/ }).click();
  await openMenu(maya.page, "Maya");
  await maya.page.getByRole("menuitem", { name: "Mark as answer", exact: true }).click();
  await expect(strip(maya.page)).toHaveCount(0);

  await expectLive(sam.page, async () => {
    await expect(samsComment(sam.page).getByText("Question · Answered")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(samsComment(sam.page).getByRole("link", { name: "See the answer" })).toBeVisible();
  });

  // Sam reopens it; it is counted again on Maya's page (FR-7).
  await openMenu(sam.page, "Sam");
  await sam.page.getByRole("menuitem", { name: "Reopen question" }).click();
  await expectLive(maya.page, async () => {
    await expect(strip(maya.page)).toHaveAccessibleName("Open questions · 1", { timeout: LIVE_WITHIN });
  });

  // The workspace pulse counts it (FR-8).
  await maya.page.goto(path.replace(/\/discussions\/.*$/, ""));
  await expect(maya.page.getByRole("region", { name: "This week" }).getByText("Open questions")).toBeVisible();
});

test("a reply is promoted to a decision that quotes it, and the reply shows it live", async ({ browser }) => {
  const { maya, sam, path } = await seed(browser);
  const prisma = await db();
  await sam.page.goto(path);
  await waitUntilLive(sam.page);

  await maya.page.goto(path);
  await openMenu(maya.page, "Sam");
  await maya.page.getByRole("menuitem", { name: "Promote to decision" }).click();
  await expect(maya.page).toHaveURL(/fromComment=/);
  const source = maya.page.getByRole("figure", { name: "Source of this proposal" });
  await expect(source).toContainText("From a comment by Sam");
  await expect(maya.page.getByLabel("Decision question")).toHaveValue("Should we ship on Friday?");
  await maya.page.getByLabel("Decision question").fill("Ship 2.0 on Tuesday");
  await maya.page.getByRole("button", { name: "Save proposal" }).click();

  await expect(maya.page).toHaveURL(/\/decisions\/c[a-z0-9]+$/, { timeout: 20_000 });
  const record = maya.page.getByRole("region", { name: "Source", exact: true });
  await expect(record).toContainText("From a comment by Sam");
  await expect(record.locator("blockquote")).toContainText("Should we ship on Friday?");
  await expect(record.getByRole("link", { name: "View the comment" })).toBeVisible();

  await expectLive(sam.page, async () => {
    // The open proposal stands under the reply (arch redesign FR-28).
    const card = sam.page.getByRole("region", { name: "Ship 2.0 on Tuesday" });
    await expect(card.getByText("A decision was proposed from this message")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(card.getByRole("link", { name: "Open the proposal" })).toBeVisible();
  });
  const decision = await prisma.decision.findFirstOrThrow({ where: { question: "Ship 2.0 on Tuesday" }, select: { sourceCommentId: true, sourceQuote: true } });
  expect(decision.sourceQuote).toContain("Should we ship on Friday?");
  expect(decision.sourceCommentId).not.toBeNull();
});

test("selected text is promoted as the quote, at phone width without sideways scrolling", async ({ browser }) => {
  const { maya, path } = await seed(browser);
  await maya.page.setViewportSize({ width: 390, height: 844 });
  await maya.page.goto(path);
  const text = samsComment(maya.page).getByText("Should we ship on Friday?");
  await expect(text).toBeVisible();

  // Select "ship on Friday" inside Sam's comment (FR-2).
  await text.evaluate((element) => {
    const node = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.includes("ship on Friday"))!;
    const start = node.textContent!.indexOf("ship on Friday");
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + "ship on Friday".length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await maya.page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Promote selection" }).click();

  const source = maya.page.getByRole("figure", { name: "Source of this proposal" });
  await expect(source.locator("blockquote")).toHaveText("ship on Friday");
  await expect(maya.page.getByLabel("Decision question")).toHaveValue("ship on Friday");
  const overflow = await maya.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
