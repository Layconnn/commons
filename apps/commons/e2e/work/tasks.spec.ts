import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Tasks, row 2 (H5 TDD, test plan; FRD F1, F2, FR-1, FR-2, FR-5, FR-6,
// FR-8, FR-78, NFR-6): Ada presses C on the Tasks page and creates a task
// for Sam; Sam's Tasks page shows it without a reload. Ada sets its due date
// with D on the focused row and Sam's My tasks (on a phone) moves it to
// Today, live; Sam ticks it Done there and Ada's list follows. The task page
// opens by key, and the phone layouts never scroll sideways.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("tasks: created with C in one tab, listed, rescheduled and closed live in the other; My tasks on a phone", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const tasksUrl = `/workspace/${workspace.id}/tasks`;

  await ada.page.goto(tasksUrl);
  await sam.page.goto(tasksUrl);
  await Promise.all([waitUntilLive(ada.page), waitUntilLive(sam.page)]);
  await expect(ada.page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
  await expect(sam.page.getByText("No tasks yet. Press C to create one, or turn a decision's follow-ups into tasks.")).toBeVisible({ timeout: 15_000 });

  // F1: C opens the form; the decision question comes first.
  await ada.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await ada.page.keyboard.press("c");
  const dialog = ada.page.getByRole("dialog", { name: "New task" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Which decision does this serve?")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill("Add the search index");
  await dialog.getByRole("button", { name: "Assignee: No one" }).click();
  await dialog.getByRole("listbox", { name: "Assignee: No one" }).getByRole("option", { name: "Sam", exact: true }).click();
  await dialog.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const prefix = (await (await db()).workspace.findUniqueOrThrow({ where: { id: workspace.id }, select: { taskPrefix: true } })).taskPrefix;
  const key = `${prefix}-1`;
  await expect(ada.page.getByRole("status").filter({ hasText: `${key} created` })).toBeVisible();

  // Sam's list shows it without a reload (FR-78).
  const samRow = sam.page.getByRole("row", { name: `${key}: Add the search index` });
  await expectLive(sam.page, async () => {
    await expect(samRow).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam opens My tasks on a phone: the task waits under "No date".
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto("/my-tasks");
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { level: 1, name: "My tasks" })).toBeVisible();
  await expect(sam.page.getByRole("table", { name: "No date" }).getByRole("link", { name: "Add the search index", exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await noHorizontalScroll(sam.page)).toBe(true);

  // FR-6: Ada focuses the row and presses D; the due date changes without opening the task.
  const adaRow = ada.page.getByRole("row", { name: `${key}: Add the search index` });
  await adaRow.focus();
  await ada.page.keyboard.press("d");
  await ada.page.getByRole("listbox", { name: `Due date of ${key}: No due date` }).getByRole("option", { name: "Today", exact: true }).click();
  await expect(adaRow.getByRole("button", { name: new RegExp(`Due date of ${key}: Today`) })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("table", { name: "Today" }).getByRole("link", { name: "Add the search index", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The row's menu has the same changes, each in its dialog.
  await chooseRowAction(ada.page, `${key} Add the search index`, "Change priority");
  const priority = ada.page.getByRole("dialog", { name: "Change priority" });
  await priority.getByRole("combobox", { name: "Priority", exact: true }).selectOption({ label: "High" });
  await priority.getByRole("button", { name: "Save", exact: true }).click();
  await expect(priority).toHaveCount(0);
  await expect.poll(async () => (await (await db()).task.findFirstOrThrow({ where: { workspaceId: workspace.id, number: 1 }, select: { priority: true } })).priority).toBe("HIGH");

  // FR-8: Sam ticks it Done; it leaves My tasks and Ada's list shows it Done.
  await sam.page.getByRole("checkbox", { name: `Done: ${key} Add the search index` }).check();
  await expect(sam.page.getByText("Nothing assigned to you. Enjoy it.")).toBeVisible({ timeout: LIVE_WITHIN });
  await expectLive(ada.page, async () => {
    await expect(adaRow.getByRole("button", { name: `Status of ${key}: Done` })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The task page opens by key, with its details.
  await ada.page.goto(`${tasksUrl}/${key.toLowerCase()}`);
  await expect(ada.page.getByRole("heading", { level: 1, name: "Add the search index" })).toBeVisible({ timeout: 15_000 });
  await expect(ada.page.getByRole("button", { name: `Status of ${key}: Done` })).toBeVisible();

  // The Tasks page on a phone: filters wrap, nothing scrolls sideways.
  await ada.page.setViewportSize(PHONE);
  await ada.page.goto(tasksUrl);
  await expect(ada.page.getByRole("group", { name: "Filters" })).toBeVisible();
  expect(await noHorizontalScroll(ada.page)).toBe(true);
});
