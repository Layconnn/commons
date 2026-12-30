import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Real time, row 6 (H3 TDD, test plan; FRD F10, FR-35 to FR-40): Maya runs a
// poll as a discussion reply, Sam votes at phone width, Maya closes it and
// converts it into a decision on the discussion's own form. Every step shows
// on the other member's open page without a reload. Polls in conversations
// share the card; their access and private scope are covered by
// poll.integration.test.mjs until the conversation view (row 3) ships.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const pollCard = (page: Page) => page.getByRole("region", { name: "Poll: Lagos or Abuja?" });

// A reply that arrives while the thread is in view shows at once; out of
// view it waits behind the "new reply" pill (live updates FR-14).
async function revealNewReply(page: Page) {
  const pill = page.getByRole("button", { name: /new repl/ });
  await expect(pollCard(page).or(pill).first()).toBeVisible({ timeout: LIVE_WITHIN });
  if (await pill.isVisible()) await pill.click();
}

test("a discussion poll: created, voted, closed and converted, with each step live for the other member", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Team offsite", body: "Where should we meet in March?" } });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  await maya.page.goto(path);
  await waitUntilLive(maya.page);

  // Maya writes the poll from the reply composer (FR-35, FR-40).
  await maya.page.getByRole("region", { name: "Add your perspective" }).getByRole("button", { name: "Poll", exact: true }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Create a poll" });
  await dialog.getByRole("button", { name: "Post poll" }).click();
  await expect(dialog.locator("p[role=alert]").first()).toHaveText("Write the question.");
  await dialog.getByLabel("Question").fill("Lagos or Abuja?");
  await dialog.getByRole("textbox", { name: "Option 1", exact: true }).fill("Lagos");
  await dialog.getByRole("textbox", { name: "Option 2", exact: true }).fill("Abuja");
  await dialog.getByRole("button", { name: "Post poll" }).click();
  await expect(dialog).toBeHidden();
  // The reply's text is the question; the card holds the options.
  const mine = pollCard(maya.page);
  await expect(mine).toBeVisible();
  await expect(maya.page.getByRole("article", { name: "Comment by Maya" }).getByText("Lagos or Abuja?").first()).toBeVisible();

  await expectLive(sam.page, async () => {
    await revealNewReply(sam.page);
    await expect(pollCard(sam.page).getByRole("radio", { name: "Abuja", exact: true })).toBeVisible();
  });

  // Sam votes; Maya's results follow (FR-36, FR-37).
  const samCard = pollCard(sam.page);
  // The radio follows the saved vote, so click and wait for the result.
  await samCard.getByRole("radio", { name: "Abuja", exact: true }).click();
  await expect(samCard.getByText("1 vote · 100%")).toBeVisible();
  await expect(samCard.getByRole("radio", { name: "Abuja", exact: true })).toBeChecked();
  await expect(samCard.getByText("Your vote")).toBeVisible();
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expectLive(maya.page, async () => {
    await expect(mine.getByText("1 vote · 100%")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(mine.getByText("Sam", { exact: true })).toBeVisible();
    await expect(mine.getByText("1 voter")).toBeVisible();
  });

  // Maya closes it; Sam can no longer vote (FR-38).
  await mine.getByRole("button", { name: "Close poll" }).click();
  await expect(mine.getByText("Closed", { exact: true })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(samCard.getByText("Closed", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(samCard.getByRole("radio")).toHaveCount(0);
    await expect(samCard.getByText(/closed by Maya/)).toBeVisible();
  });

  // Maya converts it on the discussion's own form, prefilled (FR-39).
  await mine.getByRole("link", { name: "Convert to decision" }).click();
  await expect(maya.page).toHaveURL(/fromPoll=/);
  await expect(maya.page.getByText("From a poll · Proposing closes it and links it here")).toBeVisible();
  await expect(maya.page.getByLabel("Decision question")).toHaveValue("Lagos or Abuja?");
  await expect(maya.page.getByLabel("Proposed outcome")).toHaveValue("Abuja");
  await maya.page.getByLabel("Decision question").fill("Hold the offsite in Abuja");
  await maya.page.getByRole("button", { name: "Save proposal" }).click();
  await expect(maya.page).toHaveURL(/\/decisions\/c[a-z0-9]+$/, { timeout: 20_000 });
  const fromPoll = maya.page.getByRole("region", { name: "From a poll", exact: true });
  await expect(fromPoll.getByText("1 vote · 100%")).toBeVisible();

  await expectLive(sam.page, async () => {
    await expect(samCard.getByRole("link", { name: "Converted to a decision: Hold the offsite in Abuja" })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const decision = await prisma.decision.findFirstOrThrow({ where: { question: "Hold the offsite in Abuja" }, select: { sourcePollId: true, sourceDiscussionId: true, alternatives: true } });
  expect(decision.sourcePollId).not.toBeNull();
  expect(decision.sourceDiscussionId).toBe(discussion.id);
  expect(decision.alternatives).toBe("- Lagos (0 votes)");
});
