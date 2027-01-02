import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Automations, row 9 (H5 TDD, test plan; FRD F15, FR-61 to FR-70, FR-78,
// NFR-6): Sam (a member) watches the Automations page while Ada (the owner)
// builds a rule as a sentence and turns it on; it arrives on Sam's page
// without a reload, and Sam cannot change it. With both on a project's
// board and Sam's second tab on the rule's log, Ada moves a card to In
// progress; the rule moves it on to In review after the response, and both
// the card on Sam's board and the run in Sam's log update live, with the
// rule as the actor in the task's history. The page works at phone width.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 8_000;
const PHONE = { width: 390, height: 844 };

const board = (page: Page) => page.getByRole("region", { name: /board, grouped by status/ });
const column = (page: Page, name: string) => board(page).getByRole("region", { name, exact: true });
const card = (page: Page, key: string) => board(page).getByRole("article", { name: key, exact: true });
const rules = (page: Page) => page.getByRole("table", { name: "Rules" });
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function openBoard(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Launch plan" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Tasks/ }).click();
  await expect(board(page)).toBeVisible();
}

test("automations: a rule built by a manager arrives live, and its change and run reach the other member", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const automationsPath = `/workspace/${workspace.id}/automations`;

  // Sam, a member, sees the empty page and cannot create rules (FR-61).
  await sam.page.goto(automationsPath);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Automations" })).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByText(/No rules yet\. Start from a template\./)).toBeVisible();
  await expect(sam.page.getByRole("button", { name: "New rule" })).toHaveCount(0);
  await waitUntilLive(sam.page);

  // Ada builds "When a task's status changes to In progress, then set status to In review" (F15.2).
  await ada.page.goto(automationsPath);
  await ada.page.getByRole("button", { name: "New rule" }).first().click();
  const builder = ada.page.getByRole("dialog", { name: "New rule" });
  await builder.getByRole("button", { name: "Save rule" }).click();
  await expect(builder.locator("p[role=alert]")).toHaveText("Fix the highlighted parts of the rule.");
  await expect(builder.getByText("Name the rule.")).toBeVisible();
  await builder.getByRole("textbox", { name: "Name", exact: true }).fill("Hand to review");
  await builder.getByRole("combobox", { name: "Trigger", exact: true }).selectOption({ label: "A task's status changes" });
  await builder.getByRole("combobox", { name: "To", exact: true }).selectOption("IN_PROGRESS");
  await builder.getByRole("combobox", { name: "Action 1", exact: true }).selectOption("setStatus");
  await builder.getByRole("combobox", { name: "Action 1 status", exact: true }).selectOption("IN_REVIEW");
  await expect(builder.getByText("When a task's status changes to In progress, then set status to In review.")).toBeVisible();
  await builder.getByRole("checkbox", { name: "Turn it on when saved" }).check();
  await builder.getByRole("button", { name: "Save rule" }).click();
  await expect(builder).toBeHidden();
  await expect(rules(ada.page).getByRole("button", { name: "Hand to review", exact: true })).toBeVisible();
  await expect(ada.page.getByRole("region", { name: "Hand to review", exact: true }).getByRole("switch")).toBeChecked();

  // Sam's list follows (automation.changed), read only.
  await expectLive(sam.page, async () => {
    const item = rules(sam.page).getByRole("row").filter({ hasText: "Hand to review" });
    await expect(item).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(item.getByText("When a task's status changes to In progress, then set status to In review.")).toBeVisible();
    await expect(item.getByText("On", { exact: true })).toBeVisible();
  });
  await sam.page.getByRole("button", { name: "Actions for Hand to review", exact: true }).click();
  await expect(sam.page.getByRole("menuitem")).toHaveText(["View rule", "View log", "Copy link"]);
  await sam.page.keyboard.press("Escape");
  const automation = await prisma.automation.findFirstOrThrow({ where: { workspaceId: workspace.id, name: "Hand to review" } });
  expect(automation.enabled).toBe(true);

  // A project with a task, stored the way the services store them.
  const project = await prisma.project.create({ data: { workspaceId: workspace.id, name: "Launch plan", createdById: ada.id, createdByLabel: "Ada" } });
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "LCH", taskCounter: 1 } });
  await prisma.task.create({ data: { workspaceId: workspace.id, number: 1, title: "Write the launch post", status: "TODO", position: "50", projectId: project.id, createdById: ada.id, createdByLabel: "Ada" } });
  const projectPath = `/workspace/${workspace.id}/projects/${project.id}`;

  // Sam keeps the rule's log open in a second tab.
  const log = await sam.page.context().newPage();
  await log.goto(`${automationsPath}?rule=${automation.id}`);
  const detail = log.getByRole("region", { name: "Hand to review", exact: true });
  await expect(detail).toBeVisible({ timeout: 15_000 });
  await detail.getByRole("button", { name: "Log", exact: true }).click();
  await expect(detail.getByText("This rule hasn't run yet.")).toBeVisible();
  await waitUntilLive(log);

  await openBoard(sam.page, projectPath);
  await waitUntilLive(sam.page);
  await openBoard(ada.page, projectPath);
  await waitUntilLive(ada.page);

  // Ada moves LCH-1 to In progress; the rule takes it on to In review (FR-66).
  await chooseRowAction(ada.page, "LCH-1 Write the launch post", "Move on the board");
  const moving = ada.page.getByRole("dialog", { name: "Move LCH-1" });
  await moving.getByRole("combobox", { name: "Column", exact: true }).selectOption("IN_PROGRESS");
  await moving.getByRole("button", { name: "Move", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(column(sam.page, "In review").getByRole("article", { name: "LCH-1", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(column(ada.page, "In review").getByRole("article", { name: "LCH-1", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });

  // The run shows in Sam's log (FR-68), and the history names the rule (FR-70).
  await expectLive(log, async () => {
    const row = detail.getByRole("row").filter({ hasText: "LCH-1" });
    await expect(row).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(row.getByText("Done", { exact: true })).toBeVisible();
    await expect(row).toContainText("Set status to In review");
  });
  const history = await prisma.taskEvent.findMany({ where: { task: { workspaceId: workspace.id }, field: "status" }, orderBy: { createdAt: "asc" } });
  expect(history.map((row) => row.actorLabel)).toEqual(["Ada", "Commons automation · Hand to review"]);
  expect(history[1]!.ruleId).toBe(automation.id);

  // At phone width the page stacks, without sideways scrolling (NFR-6).
  await log.setViewportSize(PHONE);
  await expect(detail).toBeVisible();
  expect(await noPageScroll(log)).toBe(true);
  await log.close();
});
