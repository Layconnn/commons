import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Decision delivery, row 4 (H5 TDD, test plan; FRD F5 to F7, FR-19 to FR-23,
// FR-26, FR-27, NFR-5, NFR-6): Ada, the decision's owner, turns its
// follow-ups into tasks from the suggestion and Sam's open record shows them
// without a reload; then Sam converts an action item that follows up another
// decision and ticks it in My action items, and Ada's record of that
// decision shows it Delivered, live. Data is seeded straight into the e2e
// database, as the other live specs do.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

type SchemaModule = typeof import("../../lib/pages/schema");
let schema: SchemaModule | undefined;
async function pageSchema(): Promise<SchemaModule> {
  if (!schema) {
    const { createJiti } = await import("jiti");
    schema = await createJiti(__filename).import<SchemaModule>("../../lib/pages/schema/index.ts");
  }
  return schema;
}

async function decidedDecision(owner: Member, workspaceId: string, question: string, followUp: string | null) {
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return prisma.decision.create({
    data: {
      workspaceId, sourceWorkspaceId: workspaceId, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: owner.id, createdByLabel: owner.name, question, outcome: "Use PostgreSQL.", rationale: "One database to run.",
      followUp, status: "DECIDED", decidedAt: new Date(), version: 2, ownerId: owner.id, idempotencyKey: `delivery-${randomUUID()}`,
    },
  });
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("follow-ups become tasks from the suggestion, and the other member's Delivery shows them live", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const decision = await decidedDecision(ada, workspace.id, "Use Postgres for search", "- Add the search index\n- [ ] Write the migration\n1. Tell support");
  const path = `/workspace/${workspace.id}/decisions/${decision.id}`;

  // Sam keeps the record open on a phone: no suggestion for him, no tasks yet.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await waitUntilLive(sam.page);
  const samDelivery = sam.page.getByRole("region", { name: "Delivery" });
  await expect(samDelivery.getByText("No tasks serve this decision yet.")).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByRole("heading", { name: "Turn the follow-ups into tasks?" })).toHaveCount(0);
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // Ada, the owner, sees the suggestion and creates the tasks.
  await ada.page.goto(path);
  await waitUntilLive(ada.page);
  const banner = ada.page.getByRole("region", { name: "Turn the follow-ups into tasks?" });
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await banner.getByRole("button", { name: "Create tasks", exact: true }).click();
  const dialog = ada.page.getByRole("dialog", { name: "Create tasks from follow-ups" });
  await expect(dialog.getByRole("list", { name: "Follow-up drafts" }).getByRole("listitem")).toHaveCount(3);
  await dialog.getByRole("textbox", { name: "Title for “Add the search index”" }).fill("Add the GIN index");
  await dialog.getByRole("button", { name: "Create 3 tasks" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  const adaDelivery = ada.page.getByRole("region", { name: "Delivery" });
  await expect(adaDelivery.getByText("0 of 3 done")).toBeVisible();

  // Sam's record follows without a reload.
  await expectLive(sam.page, async () => {
    const tasks = samDelivery.getByRole("list", { name: "Tasks serving this decision" });
    await expect(tasks.getByRole("listitem")).toHaveCount(3, { timeout: LIVE_WITHIN });
    await expect(tasks.getByRole("link", { name: "Add the GIN index" })).toBeVisible();
    await expect(samDelivery.getByText("0 of 3 done")).toBeVisible();
  });
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // Pressing again is impossible: no follow-ups are left without a task.
  await expect(ada.page.getByRole("button", { name: "Create tasks from follow-ups" })).toHaveCount(0);
  const prisma = await db();
  expect(await prisma.task.count({ where: { decisionId: decision.id, sourceKind: "FOLLOW_UP" } })).toBe(3);
});

test("a converted action item ticked in My action items delivers its decision on the owner's open record, live", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const decision = await decidedDecision(ada, workspace.id, "Move the launch to Monday", null);
  const prisma = await db();
  const { stateFromJson } = await pageSchema();
  const notes = await prisma.page.create({
    data: { workspaceId: workspace.id, position: `a${randomUUID().slice(0, 6)}`, title: "Launch sync", access: "WORKSPACE", createdById: ada.id, createdByLabel: ada.name, ownerId: ada.id },
  });
  const content = {
    type: "doc",
    content: [{ type: "taskList", attrs: { blockId: "tl" }, content: [{
      type: "taskItem", attrs: { blockId: "t1", checked: false, decisionId: decision.id },
      content: [{ type: "paragraph", attrs: { blockId: "t1-line" }, content: [{ type: "mention", attrs: { id: sam.id, label: sam.name } }, { type: "text", text: " book the venue" }] }],
    }] }],
  };
  await prisma.page.update({ where: { id: notes.id }, data: { docState: new Uint8Array(stateFromJson(content)), lastEditedAt: new Date(), lastEditedById: ada.id, lastEditedLabel: ada.name } });
  // The projection derive keeps from that content (H4 FR-67).
  await prisma.pageTask.create({ data: { workspaceId: workspace.id, pageId: notes.id, blockId: "t1", text: `@${sam.name} book the venue`, assigneeId: sam.id, decisionId: decision.id, notifiedAssigneeId: sam.id } });

  // Ada keeps the decision open: nothing serves it yet.
  const path = `/workspace/${workspace.id}/decisions/${decision.id}`;
  await ada.page.goto(path);
  await waitUntilLive(ada.page);
  const delivery = ada.page.getByRole("region", { name: "Delivery" });
  await expect(delivery.getByText("No tasks serve this decision yet.")).toBeVisible({ timeout: 15_000 });

  // Sam converts his action item; it shows its task's key.
  await sam.page.goto("/action-items");
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { level: 1, name: "My action items" })).toBeVisible();
  const menu = sam.page.getByRole("button", { name: /^Actions for .*book the venue/ });
  await menu.click();
  await sam.page.getByRole("menuitem", { name: "Convert to task" }).click();
  await sam.page.getByRole("dialog", { name: "Convert to a task?" }).getByRole("button", { name: "Convert" }).click();
  await expect(sam.page.getByRole("dialog")).toHaveCount(0, { timeout: 15_000 });
  await menu.click();
  await expect(sam.page.getByRole("menuitem", { name: /^Open task [A-Z][A-Z0-9]{1,4}-1$/ })).toBeVisible({ timeout: 15_000 });
  await sam.page.keyboard.press("Escape");

  // Ada's Delivery shows the new open task without a reload.
  await expectLive(ada.page, async () => {
    await expect(delivery.getByText("0 of 1 done")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam ticks it: the task closes, and Ada sees the decision Delivered.
  await menu.click();
  await sam.page.getByRole("menuitem", { name: "Mark done" }).click();
  await sam.page.getByRole("button", { name: "Mark as done" }).click();
  await expectLive(ada.page, async () => {
    await expect(delivery.getByText(/^Delivered on /)).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(delivery.getByText("1 of 1 done")).toBeVisible();
  });
  const task = await prisma.task.findFirstOrThrow({ where: { decisionId: decision.id } });
  expect([task.status, task.sourceKind]).toEqual(["DONE", "ACTION_ITEM"]);
  expect((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).deliveredAt).not.toBeNull();
});
