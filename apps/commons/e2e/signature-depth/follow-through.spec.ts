import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Signature depth, row 5 (H2 TDD, Test plan; FRD F8, F9, FR-23 to FR-28,
// FR-43, NFR-5): the owner finds a due revisit on Home, records it at phone
// width with an assumption failed, then records the outcome; a manager with
// the decision open sees each change without a reload.
test.setTimeout(120_000);

const LIVE_WITHIN = 5_000;

test.afterEach(clearNotificationBacklog);

const utcDay = (offset: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * 86_400_000);
};

test("the owner revisits and reviews the outcome; the manager's open record updates live", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Which database?", body: "PostgreSQL or a document store?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: "Maya", question: "Use PostgreSQL for records", outcome: "PostgreSQL.", rationale: "Transactions fit the workflow.",
      status: "DECIDED", decidedAt: new Date(Date.now() - 100 * 86_400_000), version: 2,
      ownerId: sam.id, revisitAt: utcDay(-1), outcomeReviewAt: utcDay(-1),
      idempotencyKey: `follow-${randomUUID()}`,
    },
  });
  await prisma.decisionAssumption.createMany({
    data: [
      { workspaceId: workspace.id, decisionId: decision.id, position: 0, text: "Traffic stays under 1,000 writes a second" },
      { workspaceId: workspace.id, decisionId: decision.id, position: 1, text: "The team knows SQL" },
    ],
  });
  const path = `/workspace/${workspace.id}/decisions/${decision.id}`;

  // Maya, a manager, keeps the record open.
  await maya.page.goto(path);
  await waitUntilLive(maya.page);
  const mayaSection = maya.page.getByRole("region", { name: "Follow-through" });
  await expect(mayaSection.getByText(/Revisit overdue since/)).toBeVisible();

  // Sam, the owner, on a phone: Home lists the revisit and the outcome review.
  await sam.page.setViewportSize({ width: 390, height: 844 });
  await sam.page.goto("/workspace");
  const needs = sam.page.getByRole("list", { name: "Needs you" });
  await expect(needs.getByText(/Time to revisit · due/)).toBeVisible({ timeout: 15_000 });
  await expect(needs.getByText(/outcome review due/)).toBeVisible();
  await needs.getByRole("link", { name: "Revisit", exact: true }).click();
  await expect(sam.page).toHaveURL(new RegExp(`/decisions/${decision.id}$`));

  const samSection = sam.page.getByRole("region", { name: "Follow-through" });
  await samSection.getByRole("button", { name: "Revisit", exact: true }).click();
  const revisit = sam.page.getByRole("dialog", { name: "Revisit this decision" });
  await revisit.getByRole("group", { name: /Traffic stays under/ }).getByRole("radio", { name: "Failed" }).check();
  await revisit.getByLabel("Note (optional)").first().fill("Writes doubled after the launch");
  await revisit.getByRole("button", { name: "6 months" }).click();
  // The dialog fits the phone: no horizontal page scroll (NFR-5).
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await revisit.getByRole("button", { name: "Record revisit" }).click();
  await expect(revisit).toBeHidden();
  await expect(sam.page.getByRole("region", { name: "An assumption failed" })).toBeVisible();

  await expectLive(maya.page, async () => {
    await expect(mayaSection.getByText(/Revisited · Kept, next revisit planned/)).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(maya.page.getByRole("region", { name: "An assumption failed" }).getByText("Traffic stays under 1,000 writes a second")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(mayaSection.getByText(/Revisit on /)).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The outcome review: too early to tell needs a new date.
  await samSection.getByRole("button", { name: "Review outcome" }).click();
  const outcome = sam.page.getByRole("dialog", { name: "How did it go?" });
  await outcome.getByRole("radio", { name: /Worked/ }).first().check();
  await outcome.getByLabel(/What did the team learn/).fill("Fewer incidents since the move");
  await outcome.getByRole("button", { name: "Record outcome" }).click();
  await expect(outcome).toBeHidden();

  await expectLive(maya.page, async () => {
    const latest = mayaSection.getByRole("article", { name: "Latest outcome" });
    await expect(latest.getByText("Worked", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(latest.getByText("Fewer incidents since the move")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Home no longer lists either item.
  await sam.page.goto("/workspace");
  await expect(sam.page.getByText(/Time to revisit · due/)).toHaveCount(0);
  await expect(sam.page.getByText(/outcome review due/)).toHaveCount(0);

  // Both are in the activity log with their revisions.
  const kinds = (await prisma.activityEvent.findMany({ where: { subjectId: decision.id }, select: { kind: true } })).map((row) => row.kind).sort();
  expect(kinds).toEqual(["DECISION_OUTCOME_REVIEWED", "DECISION_REVISITED"]);
});
