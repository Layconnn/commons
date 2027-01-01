import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Draft a decision, row 5 (H6 TDD, test plan; FRD F5, FR-32 to FR-35, FR-46,
// NFR-6): Ada drafts a decision from a discussion with the fake model
// (AI_FAKE_MODEL=1 in the Playwright app), uses the draft, and proposes it;
// Sam's open discussion shows the new decision without a reload, and its
// record carries "AI-assisted draft". Then Sam opens the draft sheet on a
// phone: full screen, no sideways scrolling. Data is seeded straight into
// the e2e database, as the other live specs do.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("a draft from a discussion prefills the proposal, and the other member sees the AI-assisted decision live", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  // A manager turned AI on and accepted the current terms (row 2's switch).
  await prisma.workspace.update({ where: { id: workspace.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: ada.id, aiChangedAt: new Date() } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: ada.id, title: "Search backend", body: "Which search backend should we use?" } });
  await prisma.comment.createMany({ data: [
    { discussionId: discussion.id, workspaceId: workspace.id, authorId: sam.id, body: "Postgres full-text search is enough for now.", createdAt: new Date(Date.now() - 60_000) },
    { discussionId: discussion.id, workspaceId: workspace.id, authorId: ada.id, body: "Agreed, one database to run.", createdAt: new Date(Date.now() - 30_000) },
  ] });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  const samPanel = sam.page.getByRole("complementary", { name: "About this discussion" });
  await expect(samPanel.getByText("No decision yet.", { exact: false })).toBeVisible({ timeout: 15_000 });

  // Ada drafts from the discussion's panel.
  await ada.page.goto(path);
  const panel = ada.page.getByRole("complementary", { name: "About this discussion" });
  await panel.getByRole("button", { name: "Draft a decision", exact: true }).click();
  const sheet = ada.page.getByRole("dialog", { name: "Draft from this discussion" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Drafted with AI from 3 replies. Check every field before proposing.")).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByText("Not found in the discussion").first()).toBeVisible();
  await sheet.getByRole("button", { name: "Use this draft", exact: true }).click();
  await expect(sheet).toHaveCount(0);

  // The create form opens filled, with the banner; nothing is saved yet.
  await expect(ada.page).toHaveURL(/[?&]draft=/);
  await expect(ada.page.getByRole("note").filter({ hasText: "Drafted with AI from 3 replies. Check every field before proposing." })).toBeVisible();
  const question = ada.page.getByLabel("Decision question");
  await expect(question).toHaveValue("Should we follow Search backend?");
  await expect(ada.page.getByLabel("Proposed outcome")).toHaveValue(/Search backend/);
  expect(await prisma.decision.count({ where: { workspaceId: workspace.id } })).toBe(0);
  await ada.page.getByRole("button", { name: "Save proposal" }).click();

  await expect(ada.page).toHaveURL(/\/decisions\/c[a-z0-9]+$/, { timeout: 20_000 });
  await expect(ada.page.getByText("AI-assisted draft", { exact: true })).toBeVisible();
  const decision = await prisma.decision.findFirstOrThrow({ where: { workspaceId: workspace.id }, select: { id: true, aiAssisted: true, sourceDiscussionId: true } });
  expect(decision).toMatchObject({ aiAssisted: true, sourceDiscussionId: discussion.id });

  // Sam's open discussion shows the proposal without a reload (the existing decision notices).
  await expectLive(sam.page, async () => {
    await expect(samPanel.getByRole("link", { name: /Should we follow Search backend\?/ })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await samPanel.getByRole("link", { name: /Should we follow Search backend\?/ }).click();
  await expect(sam.page).toHaveURL(new RegExp(`/decisions/${decision.id}$`));
  await expect(sam.page.getByText("AI-assisted draft", { exact: true })).toBeVisible();

  // On a phone the draft sheet fills the screen and the page never scrolls sideways.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await sam.page.getByRole("complementary", { name: "About this discussion" }).getByRole("button", { name: "Draft a decision", exact: true }).click();
  const phoneSheet = sam.page.getByRole("dialog", { name: "Draft from this discussion" });
  await expect(phoneSheet.getByRole("button", { name: "Use this draft", exact: true })).toBeEnabled({ timeout: 20_000 });
  // Measured once the sheet's opening animation (a 0.98 scale) has finished.
  await expect.poll(async () => (await phoneSheet.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(PHONE.width - 1);
  expect(await noHorizontalScroll(sam.page)).toBe(true);
  await phoneSheet.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(phoneSheet).toHaveCount(0);
});
