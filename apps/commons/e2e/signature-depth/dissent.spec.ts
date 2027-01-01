import { randomUUID } from "node:crypto";

import { expect, test, type Browser } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Signature depth, row 4 (H2 FRD, F3 and F4; FR-9 to FR-12, FR-43): a
// reviewer disagrees and commits, and a member records, edits and withdraws a
// dissent note on a finalized decision. Each change shows on a teammate's open
// record without a reload; the member works at phone width.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

async function decision(browser: Browser, status: "PROPOSED" | "DECIDED") {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Pricing", body: "Should small teams pay?" } });
  const record = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id, question: "Offer a free plan", outcome: "Free for teams under five.",
      rationale: "Growth.", idempotencyKey: `dissent-${randomUUID()}`,
      ...(status === "DECIDED" ? { status, decidedAt: new Date() } : {}),
    },
  });
  if (status === "PROPOSED") {
    await prisma.decisionReview.create({ data: { workspaceId: workspace.id, decisionId: record.id, reviewerId: sam.id, reviewerLabel: "Sam", requestedByLabel: "Maya", state: "PENDING" } });
  }
  return { maya, sam, path: `/workspace/${workspace.id}/decisions/${record.id}` };
}

test("a reviewer disagrees and commits; the author sees it counted as an approval, live", async ({ browser }) => {
  const { maya, sam, path } = await decision(browser, "PROPOSED");
  await maya.page.goto(path);
  await waitUntilLive(maya.page);
  await expect(maya.page.getByRole("heading", { name: "Review · 0 of 1 approved" })).toBeVisible();

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  const form = sam.page.getByRole("form", { name: "Your review" });
  await form.getByRole("radio", { name: "Disagree and commit" }).check();
  // A reason is required, at least 10 characters.
  await form.getByLabel("Why do you disagree?").fill("Too soon");
  await form.getByRole("button", { name: "Disagree and commit" }).click();
  await expect(form.locator("p[role=alert]")).toHaveText(/at least 10 characters/);
  await form.getByLabel("Why do you disagree?").fill("Pricing should wait a quarter.");
  await form.getByRole("button", { name: "Disagree and commit" }).click();
  await expect(sam.page.getByText("You disagreed and committed to this version. It counts as an approval.")).toBeVisible();

  await expectLive(maya.page, async () => {
    await expect(maya.page.getByRole("heading", { name: "Review · 1 of 1 approved" })).toBeVisible({ timeout: LIVE_WITHIN });
    const disagreed = maya.page.getByRole("list", { name: "Disagreed and committed", exact: true });
    await expect(disagreed).toContainText("Sam");
    await expect(disagreed).toContainText("Pricing should wait a quarter.");
  });
});

test("a member records, edits and withdraws dissent; the owner's open record follows, live", async ({ browser }) => {
  const { maya, sam, path } = await decision(browser, "DECIDED");
  await maya.page.goto(path);
  await waitUntilLive(maya.page);
  await expect(maya.page.getByRole("heading", { name: "Who objected", exact: true })).toBeVisible();

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await sam.page.getByRole("button", { name: "Record dissent" }).click();
  await sam.page.getByLabel("Why do you disagree?").fill("We should have waited for the pricing survey.");
  await sam.page.getByRole("button", { name: "Record dissent" }).click();
  const samNotes = sam.page.getByRole("list", { name: "Dissent notes" });
  await expect(samNotes).toContainText("We should have waited for the pricing survey.");
  // One note per member: no second Record dissent.
  await expect(sam.page.getByRole("button", { name: "Record dissent" })).toHaveCount(0);

  const mayaNotes = maya.page.getByRole("list", { name: "Dissent notes" });
  await expectLive(maya.page, async () => {
    await expect(maya.page.getByRole("heading", { name: "Sam objected" })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(mayaNotes).toContainText("Sam");
    await expect(mayaNotes).toContainText("We should have waited for the pricing survey.");
  });
  // The owner cannot change someone else's note.
  await expect(maya.page.getByRole("button", { name: "Edit your dissent" })).toHaveCount(0);

  await sam.page.getByRole("button", { name: "Edit your dissent" }).click();
  await sam.page.getByLabel("Edit your dissent").fill("We should have waited for the full pricing survey.");
  await sam.page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(samNotes).toContainText("We should have waited for the full pricing survey.");

  await expectLive(maya.page, async () => {
    await expect(mayaNotes).toContainText("We should have waited for the full pricing survey.", { timeout: LIVE_WITHIN });
    await maya.page.getByText(/Edited · earlier version/).click();
    await expect(maya.page.getByRole("list", { name: "Earlier versions" })).toContainText("We should have waited for the pricing survey.");
  });

  await sam.page.getByRole("button", { name: "Withdraw your dissent" }).click();
  await sam.page.getByRole("dialog", { name: "Withdraw your dissent?" }).getByRole("button", { name: "Withdraw dissent" }).click();
  await expect(sam.page.getByRole("button", { name: "Record dissent" })).toBeVisible();

  await expectLive(maya.page, async () => {
    await expect(mayaNotes).toHaveCount(0, { timeout: LIVE_WITHIN });
    await expect(maya.page.getByText(/Nobody has recorded dissent/)).toBeVisible();
  });
});
