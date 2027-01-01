import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// The decision record in the arch design (arch redesign FRD, FR-27, FR-35,
// FR-38 to FR-41; TDD row B6): the bridge moves when a reason gives way in
// another session, "More" works from the keyboard, and the record fits every
// width with its top bar in one row.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

test("a reason gives way on the open record; More works by keyboard; the record fits every width", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Sessions", body: "Where?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya",
      question: "Sessions live in Redis", outcome: "Keep them in Redis.", rationale: "Reads are quick.", status: "PROPOSED", version: 1, idempotencyKey: `record-${randomUUID()}`,
    },
  });
  await prisma.decisionAssumption.createMany({ data: ["Reads stay under 5 ms", "One instance is enough", "The team knows it"].map((text, position) => ({ workspaceId: workspace.id, decisionId: decision.id, position, text })) });
  const path = `/workspace/${workspace.id}/decisions/${decision.id}`;

  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("button", { name: "One instance is enough Marked as holding" })).toBeVisible();

  const page = maya.page;
  await page.goto(path);
  await page.getByRole("button", { name: "Edit assumptions" }).click();
  await page.getByLabel("State of assumption 2").selectOption("FAILED");
  await page.getByRole("button", { name: "Save assumptions" }).click();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("button", { name: "One instance is enough No longer true" })).toBeVisible({ timeout: 5_000 });
    await expect(sam.page.getByText("“One instance is enough” is no longer true.")).toBeVisible();
  });

  for (const width of [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("button", { name: "Finalize decision" })).toBeVisible();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(fits, `no sideways scroll at ${width} px`).toBe(true);
    const finalize = (await page.getByRole("button", { name: "Finalize decision" }).boundingBox())!;
    const more = (await page.getByRole("button", { name: "More actions" }).boundingBox())!;
    expect(Math.abs(finalize.y + finalize.height / 2 - more.y - more.height / 2), `one row of actions at ${width} px`).toBeLessThan(4);
  }

  // At phone width, from the keyboard: open More, reach Delete, go back.
  const more = page.getByRole("button", { name: "More actions" });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Edit proposal" })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Delete proposal" })).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog", { name: "Delete this proposal?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(more).toBeFocused();
});
