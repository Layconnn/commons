import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Projects and boards, row 5 (H5 TDD, test plan; FRD F8, F9, FR-29 to FR-37,
// FR-78, NFR-5, NFR-6): Ada creates a project and Sam, on the Projects page,
// sees it arrive without a reload. Tasks are seeded into it the way the task
// service stores them (a number and a fractional position). With both on the
// project's board, Ada changes the project's status, drags a card to another
// column, and moves another with the keyboard only (Space, arrows, Space);
// each change appears on Sam's board within seconds. Sam's board then works
// at phone width: one column with a switcher and no sideways page scroll.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const board = (page: Page) => page.getByRole("region", { name: /board, grouped by status/ });
const column = (page: Page, name: string) => board(page).getByRole("region", { name, exact: true });
const card = (page: Page, key: string) => board(page).getByRole("article", { name: key, exact: true });
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function openTasks(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Launch plan" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Tasks/ }).click();
  await expect(board(page)).toBeVisible();
}

test("projects: a new project arrives live, and board moves by drag and by keyboard reach the other member", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const projectsPath = `/workspace/${workspace.id}/projects`;

  // Sam watches the Projects page while Ada creates a project (FR-29, FR-30).
  await sam.page.goto(projectsPath);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByText("No projects yet. A project groups tasks toward one or more decisions.")).toBeVisible();
  await waitUntilLive(sam.page);

  await ada.page.goto(projectsPath);
  await ada.page.getByRole("button", { name: "New project" }).first().click();
  const form = ada.page.getByRole("dialog", { name: "New project" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Launch plan");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(ada.page.getByRole("heading", { level: 1, name: "Launch plan" })).toBeVisible({ timeout: 15_000 });
  const projectPath = new URL(ada.page.url()).pathname;

  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: "Launch plan", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Tasks in the project, stored as the task service stores them.
  const project = await prisma.project.findFirstOrThrow({ where: { workspaceId: workspace.id, name: "Launch plan" } });
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "LCH", taskCounter: 3 } });
  await prisma.task.createMany({
    data: [
      { workspaceId: workspace.id, number: 1, title: "Write the launch post", status: "TODO", position: "50", projectId: project.id, createdById: ada.id, createdByLabel: "Ada" },
      { workspaceId: workspace.id, number: 2, title: "Record the demo", status: "TODO", position: "51", projectId: project.id, createdById: ada.id, createdByLabel: "Ada" },
      { workspaceId: workspace.id, number: 3, title: "Book the venue", status: "IN_PROGRESS", position: "52", projectId: project.id, createdById: ada.id, createdByLabel: "Ada" },
    ],
  });

  await openTasks(sam.page, projectPath);
  await waitUntilLive(sam.page);
  await openTasks(ada.page, projectPath);
  await waitUntilLive(ada.page);
  await expect(column(sam.page, "Todo").getByRole("article")).toHaveCount(2);

  // A status change on the project reaches Sam's header (FR-32, project.changed).
  await ada.page.getByRole("combobox", { name: "Project status" }).selectOption("ACTIVE");
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("combobox", { name: "Project status" })).toHaveValue("ACTIVE", { timeout: LIVE_WITHIN });
  });

  // Ada drags LCH-1 to In progress (FR-35); Sam's board follows.
  await card(ada.page, "LCH-1").dragTo(column(ada.page, "In progress"));
  await expect(column(ada.page, "In progress").getByRole("article", { name: "LCH-1", exact: true })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(column(sam.page, "In progress").getByRole("article", { name: "LCH-1", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(column(sam.page, "Todo").getByRole("article")).toHaveCount(1);
  });

  // Keyboard only (FR-36): focus LCH-2, Space picks it up, Right Arrow twice
  // reaches In review, Space drops it. Each step is announced.
  const announcer = ada.page.locator("[aria-live=polite]").filter({ hasText: /LCH-2/ });
  await card(ada.page, "LCH-2").getByRole("link").focus();
  await ada.page.keyboard.press(" ");
  await expect(announcer).toContainText("LCH-2 picked up. LCH-2, Todo, position 1 of 1.");
  await ada.page.keyboard.press("ArrowRight");
  await ada.page.keyboard.press("ArrowRight");
  await expect(announcer).toContainText("LCH-2, In review, position 1 of 1");
  await ada.page.keyboard.press(" ");
  await expect(announcer).toContainText("LCH-2 dropped. LCH-2, In review, position 1 of 1.");
  await expect(card(ada.page, "LCH-2").getByRole("link")).toBeFocused();
  await expectLive(sam.page, async () => {
    await expect(column(sam.page, "In review").getByRole("article", { name: "LCH-2", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const moved = await prisma.task.findFirstOrThrow({ where: { workspaceId: workspace.id, number: 2 }, select: { status: true } });
  expect(moved.status).toBe("IN_REVIEW");
  expect(await prisma.taskEvent.count({ where: { task: { workspaceId: workspace.id }, field: "status" } })).toBe(2);

  // Every card's menu can move it without dragging (WCAG 2.5.7).
  await chooseRowAction(ada.page, "LCH-3 Book the venue", "Move on the board");
  const moving = ada.page.getByRole("dialog", { name: "Move LCH-3" });
  await moving.getByRole("combobox", { name: "Column", exact: true }).selectOption("DONE");
  await moving.getByRole("button", { name: "Move", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(column(sam.page, "Done").getByRole("article", { name: "LCH-3", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // At phone width the board shows one column with a switcher, inside its own scroll region (F9.4, NFR-6).
  await sam.page.setViewportSize(PHONE);
  const switcher = sam.page.getByRole("combobox", { name: "Column" });
  await expect(switcher).toBeVisible();
  await expect(column(sam.page, "Backlog")).toBeVisible();
  await expect(column(sam.page, "Done")).toBeHidden();
  await switcher.selectOption({ label: "Done (1)" });
  await expect(column(sam.page, "Done").getByRole("article", { name: "LCH-3", exact: true })).toBeVisible();
  expect(await noPageScroll(sam.page)).toBe(true);
});
