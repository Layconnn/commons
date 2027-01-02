import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// The audit log, row 5 (H7 TDD, test plan; FRD F5, FR-27 to FR-31, FR-76,
// NFR-6): Amy (an admin) keeps the audit log open while Olu (the owner)
// changes Sam's role; "1 new event" appears without moving her list or
// reloading, and choosing it shows the entry. She filters it, opens an invite
// link's details, exports a CSV, and reads it on a phone. Sam's access
// follows his role.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 8_000;
const PHONE = { width: 390, height: 844 };

const table = (page: Page) => page.getByRole("table", { name: "Audit log, newest first" });
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("audit log: a role change reaches an admin's open log as a new event, and is filtered and exported", async ({ browser }) => {
  const olu = await signUp(browser, "Olu");
  const amy = await signUp(browser, "Amy");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(olu, amy, sam);
  const prisma = await db();
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: amy.id } }, data: { role: "ADMIN" } });
  const auditPath = `/workspace/${workspace.id}/settings/audit`;

  // A member sees neither the page nor its entry.
  await sam.page.goto(auditPath);
  await expect(sam.page.getByText("You don't have access to this page.")).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByRole("link", { name: "Audit log", exact: true })).toHaveCount(0);

  await amy.page.goto(auditPath);
  await expect(amy.page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible({ timeout: 15_000 });
  await expect(amy.page.getByText("No events yet.")).toBeVisible();
  await waitUntilLive(amy.page);

  // Olu makes Sam an admin in another browser.
  await olu.page.goto(`/workspace/${workspace.id}/members`);
  await chooseRowAction(olu.page, "Sam", "Change role");
  const role = olu.page.getByRole("dialog", { name: "Change Sam’s role" });
  await role.getByRole("combobox", { name: "Role", exact: true }).selectOption("ADMIN");
  await role.getByRole("button", { name: "Change role", exact: true }).click();

  const notice = amy.page.getByRole("button", { name: "1 new event", exact: true });
  await expectLive(amy.page, async () => {
    await expect(notice).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(amy.page.getByText("No events yet.")).toBeVisible();
    await notice.click();
    const row = table(amy.page).getByRole("row").nth(1);
    await expect(row).toContainText("Olu changed the role of Sam from member to admin");
    await expect(notice).toHaveCount(0);
  });

  // An invite link Olu makes arrives the same way, with its details.
  await olu.page.getByRole("button", { name: "Invite people", exact: true }).click();
  await olu.page.getByRole("dialog", { name: "Invite people" }).getByRole("button", { name: "Create link", exact: true }).click();
  await expect(olu.page.getByRole("dialog", { name: "Your invite link" })).toBeVisible();
  await expect(notice).toBeVisible({ timeout: LIVE_WITHIN });
  await notice.click();
  const invite = table(amy.page).getByRole("row").filter({ hasText: "created the invite link for members" });
  await expect(invite).toBeVisible();
  await expect(invite).not.toContainText("now");
  await invite.getByRole("button", { name: /^View details: / }).click();
  const details = amy.page.getByRole("dialog");
  await expect(details.getByText("Owner", { exact: true })).toBeVisible();
  await expect(details.getByText("IP address")).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).click();

  // Filters narrow the list, live in the address and survive a reload.
  await amy.page.getByRole("button", { name: "Action filter: Any action", exact: true }).click();
  await amy.page.getByRole("combobox", { name: "Filter: Action filter: Any action" }).fill("role changed");
  await amy.page.getByRole("option", { name: "Member role changed", exact: true }).click();
  await expect(amy.page).toHaveURL(/action=MEMBER_ROLE_CHANGED/);
  await expect(table(amy.page).getByRole("row")).toHaveCount(2);
  await amy.page.reload();
  await expect(table(amy.page).getByRole("row")).toHaveCount(2, { timeout: 15_000 });

  // The export holds the filtered rows, and is itself an entry.
  await amy.page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([amy.page.waitForEvent("download"), amy.page.getByRole("menuitem", { name: /^CSV/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/-audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv.trim().split("\r\n")).toHaveLength(2);
  expect(csv).toContain("MEMBER_ROLE_CHANGED");
  await expect(amy.page.getByText("Downloading 1 entry.")).toBeVisible();
  await amy.page.getByRole("button", { name: "Clear filter", exact: true }).click();
  await expect(table(amy.page).getByRole("row").filter({ hasText: "exported the audit log" })).toBeVisible();

  // Sam, an admin now, can open it: on a phone each entry is one row, and its details hold the rest.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(auditPath);
  await expect(table(sam.page).getByText("changed the role of Sam from member to admin")).toBeVisible({ timeout: 15_000 });
  await chooseRowAction(sam.page, "Olu changed the role of Sam from member to admin", "View details");
  await expect(sam.page.getByRole("dialog").getByText("Owner now")).toBeVisible();
  expect(await noPageScroll(sam.page)).toBe(true);

  for (const member of [olu, amy, sam]) await member.context.close();
});
