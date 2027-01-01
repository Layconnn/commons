import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "./helpers/live";

// The discussion page in the arch design (arch redesign FRD, FR-28, FR-29; TDD
// row B8): an open proposal stands in the thread, live, without touching what
// someone is writing, and the page and its proposal form fit every width.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

test("a proposal joins the open thread live and keeps the reader's words; the page and its form fit every width", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Where do sessions go?", body: "We should agree before the next upgrade." } });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  const page = maya.page;
  await page.goto(path);
  await waitUntilLive(page);
  const words = page.getByRole("textbox", { name: "Your reply", exact: true });
  await words.fill("Half a thought about sessions");

  await sam.page.goto(path);
  await sam.page.getByRole("button", { name: "Propose decision" }).click();
  await sam.page.getByLabel("Decision question").fill("Move sessions to Valkey");
  await sam.page.getByRole("button", { name: "Save proposal" }).click();
  await expect(sam.page).toHaveURL(/\/decisions\/c[a-z0-9]+$/, { timeout: 20_000 });

  const card = page.getByRole("region", { name: "Move sessions to Valkey" });
  await expectLive(page, async () => {
    await expect(card.getByText("A decision was proposed in this discussion")).toBeVisible({ timeout: 5_000 });
  });
  await expect(words).toHaveValue("Half a thought about sessions");
  await expect(words).toBeFocused();

  // It leaves the thread once it is decided; the list beside it keeps it.
  await prisma.decision.create({ data: { workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya", question: "Settled already", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID() } });
  await page.reload();
  await expect(page.getByRole("complementary", { name: "About this discussion" }).getByRole("listitem").filter({ hasText: "Settled already" })).toContainText("Decided");
  await expect(page.getByRole("region", { name: "Settled already" })).toHaveCount(0);

  await page.getByRole("button", { name: "Propose decision" }).click();
  const types = page.getByRole("group", { name: "Decision type" });
  for (const width of [1440, 1280, 820, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(types).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width} px`).toBe(true);
    // No word of a type card is split over two lines.
    const split = await types.evaluate((group) => [...group.querySelectorAll("label span")].flatMap((span) => {
      const text = span.firstChild!;
      return [...text.textContent!.matchAll(/\S+/g)].flatMap((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1 ? [word[0]] : [];
      });
    }));
    expect(split, `whole words at ${width} px`).toEqual([]);
  }
});
