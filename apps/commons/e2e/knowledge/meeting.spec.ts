import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Meeting notes, row 11 (H4 TDD, test plan; FRD F14, FR-65 to FR-69, FR-72,
// NFR-2, NFR-5): Sam ticks his overdue action item in My action items and
// Ada, on the decision it follows up, sees it done without a reload; Ada
// unticks it there and it comes back on Sam's list; Sam marks it done from
// Needs you. A private page's item never reaches Sam. With the page view
// (the pages row), the meeting panel proposes a decision line and the other
// member's panel shows it proposed, live. Content is seeded through the page
// schema the way row 3's editor stores it, with the to-do projection derive
// keeps (meeting.integration.test.mjs covers derive and the relay).
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };
const DAY = 24 * 60 * 60 * 1000;

type SchemaModule = typeof import("../../lib/pages/schema");
let schema: SchemaModule | undefined;
async function pageSchema(): Promise<SchemaModule> {
  if (!schema) {
    const { createJiti } = await import("jiti");
    schema = await createJiti(__filename).import<SchemaModule>("../../lib/pages/schema/index.ts");
  }
  return schema;
}

const text = (value: string) => ({ type: "text", text: value });
const mention = (member: Member) => ({ type: "mention", attrs: { id: member.id, label: member.name } });
const paragraph = (blockId: string, ...content: object[]) => ({ type: "paragraph", attrs: { blockId }, content });
const heading = (blockId: string, value: string) => ({ type: "heading", attrs: { blockId, level: 2 }, content: [text(value)] });
const todo = (blockId: string, attrs: Record<string, unknown>, ...content: object[]) => ({ type: "taskItem", attrs: { blockId, checked: false, ...attrs }, content: [paragraph(`${blockId}-line`, ...content)] });
const isoDay = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const dayDate = (offset: number) => new Date(`${isoDay(offset)}T00:00:00.000Z`);

async function seedNotes(ada: Member, sam: Member, workspaceId: string, access: "WORKSPACE" | "PRIVATE" = "WORKSPACE", title = "Launch sync") {
  const prisma = await db();
  const { stateFromJson } = await pageSchema();
  const notes = await prisma.page.create({
    data: { workspaceId, position: `a${randomUUID().slice(0, 6)}`, title, access, createdById: ada.id, createdByLabel: ada.name, ownerId: ada.id },
  });
  const decision = await prisma.decision.create({
    data: {
      workspaceId, createdById: ada.id, createdByLabel: ada.name, question: "Hire two designers", sourceDiscussionTitle: title,
      sourcePageId: notes.id, sourcePageBlockId: "d1", sourceQuote: "Hire two designers", idempotencyKey: `meet-${randomUUID()}`,
    },
  });
  const content = {
    type: "doc",
    content: [
      heading("h-att", "Attendees"),
      paragraph("att", mention(ada), text(" "), mention(sam)),
      heading("h-notes", "Notes"),
      paragraph("n1", text("Decided: move the launch to Monday")),
      { type: "decisionDraft", attrs: { blockId: "d1" }, content: [text("Hire two designers")] },
      { type: "decisionEmbed", attrs: { blockId: "e1", decisionId: decision.id } },
      heading("h-act", "Action items"),
      { type: "taskList", attrs: { blockId: "tl" }, content: [
        todo("t1", { decisionId: decision.id }, mention(sam), text(" book the venue "), { type: "dateChip", attrs: { date: isoDay(-1) } }),
        todo("t2", {}, text("Write the brief")),
      ] },
    ],
  };
  await prisma.page.update({ where: { id: notes.id }, data: { docState: new Uint8Array(stateFromJson(content)), lastEditedAt: new Date(), lastEditedById: ada.id, lastEditedLabel: ada.name } });
  // The projection derive keeps from that content (FR-67).
  const task = await prisma.pageTask.create({
    data: { workspaceId, pageId: notes.id, blockId: "t1", text: `@${sam.name} book the venue ${isoDay(-1)}`, assigneeId: sam.id, dueOn: dayDate(-1), decisionId: decision.id, notifiedAssigneeId: sam.id },
  });
  await prisma.pageTask.create({ data: { workspaceId, pageId: notes.id, blockId: "t2", text: "Write the brief" } });
  return { notes, decision, task };
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("action items: ticked in My action items, unticked on the decision's Follow-ups, done from Needs you, each live; private items stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const { decision } = await seedNotes(ada, sam, workspace.id);
  await seedNotes(ada, sam, workspace.id, "PRIVATE", "Salary notes");

  // Sam, on a phone, opens My action items: his overdue item, not the private page's.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto("/action-items");
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { level: 1, name: "My action items" })).toBeVisible();
  const overdue = sam.page.getByRole("table", { name: "Overdue" });
  await expect(overdue.getByRole("checkbox", { name: /Done: .*book the venue/ })).toBeVisible();
  // The page is in the menu where its column has no room.
  await overdue.getByRole("button", { name: /^Actions for .*book the venue/ }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Open in page" })).toHaveAttribute("href", /\/pages\/.+#b-t1$/);
  await sam.page.keyboard.press("Escape");
  await expect(sam.page.getByText("Salary notes")).toHaveCount(0);
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // Ada has the decision open: one follow-up, not done.
  await ada.page.goto(`/workspace/${workspace.id}/decisions/${decision.id}`);
  await waitUntilLive(ada.page);
  await expect(ada.page.getByRole("heading", { name: "Follow-ups · 0 of 1 done" })).toBeVisible({ timeout: 15_000 });

  // Sam ticks it; Ada's Follow-ups follow without a reload.
  await overdue.getByRole("checkbox", { name: /Done: .*book the venue/ }).check();
  await expect(sam.page.getByRole("table", { name: "Overdue" })).toHaveCount(0);
  await expectLive(ada.page, async () => {
    await expect(ada.page.getByRole("heading", { name: "Follow-ups · 1 of 1 done" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada (an editor of the page) unticks it there; it comes back on Sam's list.
  const followUps = ada.page.getByRole("table", { name: "Follow-ups" });
  await followUps.getByRole("checkbox", { name: /Done: .*book the venue/ }).uncheck();
  await expect(ada.page.getByRole("heading", { name: "Follow-ups · 0 of 1 done" })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("table", { name: "Overdue" }).getByRole("checkbox", { name: /Done: .*book the venue/ })).not.toBeChecked({ timeout: LIVE_WITHIN });
  });

  // Needs you on Home shows the overdue item with Done; Done ticks it, and Ada sees it.
  await sam.page.goto("/workspace");
  await expect(sam.page.getByText("assigned you an action item in")).toBeVisible({ timeout: 15_000 });
  await sam.page.getByRole("button", { name: "Mark action item done: Launch sync" }).click();
  await expect(sam.page.getByText("assigned you an action item in")).toHaveCount(0, { timeout: LIVE_WITHIN });
  await expectLive(ada.page, async () => {
    await expect(ada.page.getByRole("heading", { name: "Follow-ups · 1 of 1 done" })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  // The tick went through the page's document (FR-69: ticked in the page for
  // everyone): Sam's change is in the page's log and the projection follows it.
  const prisma = await db();
  const ticked = await prisma.pageTask.findFirstOrThrow({ where: { workspaceId: workspace.id, blockId: "t1", page: { title: "Launch sync" } } });
  expect(ticked.checked).toBe(true);
  expect(await prisma.pageUpdate.count({ where: { pageId: ticked.pageId, userId: sam.id } })).toBeGreaterThanOrEqual(2);
});

// Until the pages row ships page.get, the page view says pages are on their way.
async function pageViewReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Pages are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("meeting panel: a decision line proposed by one member shows as proposed in the other's panel, live", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const { notes } = await seedNotes(ada, sam, workspace.id);
  const path = `/workspace/${workspace.id}/pages/${notes.id}`;

  await ada.page.goto(path);
  test.skip(!(await pageViewReady(ada.page)), "The page view arrives with the pages row (page.get).");
  await waitUntilLive(ada.page);
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  await waitUntilLive(sam.page);

  // Both open From these notes: the line, the proposed Decision to record, two action items.
  await ada.page.getByRole("button", { name: /From these notes/ }).click();
  const adaPanel = ada.page.getByRole("complementary", { name: "From these notes" });
  const line = adaPanel.getByRole("table", { name: "Decision lines" }).getByRole("row").filter({ hasText: "move the launch to Monday" });
  await expect(line.getByText("Not proposed")).toBeVisible();
  await expect(adaPanel.getByRole("table", { name: "Action items" }).getByRole("rowheader")).toHaveCount(2);
  await sam.page.getByRole("button", { name: /From these notes/ }).click();
  const samPanel = sam.page.getByRole("complementary", { name: "From these notes" });
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // Sam proposes the line; Ada's panel shows it proposed without a reload.
  await samPanel.getByRole("button", { name: "Actions for move the launch to Monday", exact: true }).click();
  await sam.page.getByRole("menuitem", { name: "Propose", exact: true }).click();
  await sam.page.getByRole("dialog", { name: "Propose this decision?" }).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(samPanel.getByText("Proposed 1 decision.")).toBeVisible();
  await expectLive(ada.page, async () => {
    await expect(line.getByText("Proposed", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(adaPanel.getByText("Not proposed")).toHaveCount(0);
  });
  const prisma = await db();
  const proposed = await prisma.decision.findFirstOrThrow({ where: { sourcePageId: notes.id, sourcePageBlockId: "n1" } });
  expect(proposed.question).toBe("move the launch to Monday");
});
