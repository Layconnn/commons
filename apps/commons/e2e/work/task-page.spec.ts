import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// The task page, row 3 (H5 TDD, test plan; FRD F3, F4, FR-14 to FR-16,
// FR-78, NFR-6): Ada at desktop width and Sam on a phone have the same task
// open. Ada comments, edits and deletes her comment, renames the task and
// writes its description; each step arrives on Sam's page without a reload,
// with the history lines. Sam cannot edit Ada's comment or delete the task;
// when Ada deletes it, Sam's page says so. The task is seeded the way the
// tasks row writes one.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const activity = (page: Page) => page.locator("section[aria-labelledby=task-activity-heading]");
const commentBy = (page: Page, name: string) => activity(page).getByRole("listitem", { name: `Comment by ${name}`, exact: true });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

// Until the tasks row ships task.get, the task page says tasks are on their way.
async function taskPageReady(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  const waiting = page.getByText("Tasks are on their way");
  await expect(heading.or(waiting).first()).toBeVisible({ timeout: 15_000 });
  return !(await waiting.isVisible());
}

test("task page: comments, edits, title, description and deletion arrive live for the other member, with history", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "LIV", taskCounter: 1 } });
  await prisma.task.create({
    data: { workspaceId: workspace.id, number: 1, title: "Add search index", position: "a0", createdById: ada.id, createdByLabel: "Ada" },
  });
  const path = `/workspace/${workspace.id}/tasks/LIV-1`;

  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(path);
  test.skip(!(await taskPageReady(sam.page)), "The task page arrives with the tasks row (task.get).");
  await waitUntilLive(sam.page);
  await ada.page.goto(path);
  await waitUntilLive(ada.page);
  await expect(ada.page.getByRole("heading", { level: 1, name: "Add search index" })).toBeVisible();
  expect(await noSideScroll(sam.page)).toBe(true);

  // Ada comments (F4); Sam's activity follows.
  const box = ada.page.getByRole("textbox", { name: "Comment", exact: true });
  await ada.page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(activity(ada.page).locator("p[role=alert]")).toHaveText("Write a comment.");
  await box.fill("Index **titles** first.");
  await box.press("Control+Enter");
  await expect(commentBy(ada.page, "Ada")).toBeVisible();
  await expect(box).toHaveValue("");
  await expectLive(sam.page, async () => {
    await expect(commentBy(sam.page, "Ada").getByText("titles", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  // Sam may not edit or delete Ada's comment.
  await expect(sam.page.getByRole("button", { name: "Edit comment by Ada", exact: true })).toHaveCount(0);
  await expect(sam.page.getByRole("button", { name: "Delete comment by Ada", exact: true })).toHaveCount(0);

  // Sam replies from the phone; Ada sees it.
  await sam.page.getByRole("textbox", { name: "Comment", exact: true }).fill("On it after lunch.");
  await sam.page.getByRole("button", { name: "Comment", exact: true }).click();
  await expectLive(ada.page, async () => {
    await expect(commentBy(ada.page, "Sam").getByText("On it after lunch.")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada edits her comment: "(edited)" shows for Sam.
  await commentBy(ada.page, "Ada").hover();
  await ada.page.getByRole("button", { name: "Edit comment by Ada", exact: true }).click();
  const edit = ada.page.getByRole("textbox", { name: "Edit comment", exact: true });
  await edit.fill("Index titles and descriptions.");
  await ada.page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expectLive(sam.page, async () => {
    await expect(commentBy(sam.page, "Ada").getByText("Index titles and descriptions.")).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(commentBy(sam.page, "Ada").getByText("(edited)")).toBeVisible();
  });

  // Ada renames the task in place; Sam's header and history follow (FR-14, FR-16).
  await ada.page.getByRole("button", { name: "Edit title", exact: true }).click();
  const title = ada.page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Add a search index");
  await title.press("Enter");
  await expect(ada.page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await expect(ada.page.getByRole("heading", { level: 1, name: "Add a search index" })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("heading", { level: 1, name: "Add a search index" })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(activity(sam.page).getByText(/renamed the task from “Add search index” to “Add a search index”/)).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Ada writes the description with Markdown; Sam sees it rendered.
  await ada.page.getByRole("button", { name: "Add a description…", exact: true }).click();
  const description = ada.page.getByRole("textbox", { name: "Description", exact: true });
  await description.fill("Start with **titles**, then bodies.");
  await description.press("Control+Enter");
  await expect(description).toHaveCount(0);
  await expectLive(sam.page, async () => {
    await expect(sam.page.locator("section[aria-labelledby=task-description-heading]").getByText("titles", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(activity(sam.page).getByText(/updated the description/)).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Comments only hides the history lines.
  await sam.page.getByRole("switch", { name: "Comments only", exact: true }).click();
  await expect(activity(sam.page).getByText(/updated the description/)).toHaveCount(0);
  await expect(commentBy(sam.page, "Sam")).toBeVisible();
  await sam.page.getByRole("switch", { name: "Comments only", exact: true }).click();

  // Ada deletes her comment: it reads as deleted for Sam.
  await commentBy(ada.page, "Ada").hover();
  await ada.page.getByRole("button", { name: "Delete comment by Ada", exact: true }).click();
  await ada.page.getByRole("button", { name: "Delete", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(commentBy(sam.page, "Ada").getByText("This comment was deleted.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await noSideScroll(sam.page)).toBe(true);

  // Sam (not the creator, not a manager) has no Delete; Ada deletes the task
  // and Sam's page says it was deleted.
  await sam.page.getByRole("button", { name: "More actions for LIV-1", exact: true }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Copy link", exact: true })).toBeVisible();
  await expect(sam.page.getByRole("menuitem", { name: "Delete task", exact: true })).toHaveCount(0);
  await sam.page.keyboard.press("Escape");
  await ada.page.getByRole("button", { name: "More actions for LIV-1", exact: true }).click();
  await ada.page.getByRole("menuitem", { name: "Delete task", exact: true }).click();
  await ada.page.getByRole("dialog", { name: "Delete LIV-1?" }).getByRole("button", { name: "Delete LIV-1", exact: true }).click();
  await expect(ada.page).toHaveURL(new RegExp(`/workspace/${workspace.id}/tasks$`), { timeout: 15_000 });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("This task was deleted.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
});
