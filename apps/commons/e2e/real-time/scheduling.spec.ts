import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Real time, row 7 (H3 TDD, test plan; FRD F11, F12, FR-41 to FR-47, FR-66,
// NFR-5): Maya schedules a reply with Send later; her second device's
// Scheduled list updates live; at its time the sweep posts it and Sam, reading
// the discussion, sees it arrive. Sam sets a reminder on the discussion; when
// it fires it waits in his Needs you with Done and Snooze. Lists fit a phone.
test.setTimeout(150_000);

const LIVE_WITHIN = 5_000;

test.afterEach(clearNotificationBacklog);

// The runner through the sweep route, with the run secret CI sets (the TDD's
// test plan). Without it, Send now delivers the same way.
async function runSweep(page: Page): Promise<boolean> {
  const secret = process.env.DIGEST_RUN_SECRET;
  if (!secret) return false;
  const response = await page.request.post("/api/realtime/sweep", { headers: { authorization: `Bearer ${secret}` } });
  expect(response.status()).toBe(200);
  expect((await response.json()).done).toBe(true);
  return true;
}

test("send later: scheduled from the reply form, listed live on a second device, posted at its time", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: sam.id, title: "Release checklist", body: "What do we still need before Friday?" } });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  // Maya's second device keeps Scheduled open.
  const mayaPhone = await signInAgain(browser, maya);
  await mayaPhone.page.setViewportSize({ width: 390, height: 844 });
  await mayaPhone.page.goto("/scheduled");
  await expect(mayaPhone.page.getByText("Nothing scheduled. Use Send later next to Send.")).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(mayaPhone.page);

  // Sam reads the discussion.
  await sam.page.goto(path);
  await waitUntilLive(sam.page);

  // Maya writes a reply and sends it later.
  await maya.page.goto(path);
  const composer = maya.page.getByRole("region", { name: "Add your perspective" });
  await composer.getByRole("textbox").first().fill("Changelog is drafted; I'll post the link at standup.");
  await composer.getByRole("button", { name: "Send later", exact: true }).click();
  const dialog = maya.page.getByRole("dialog", { name: "Send later" });
  await dialog.getByRole("radio", { name: /Tomorrow at 09:00/ }).check();
  await dialog.getByRole("button", { name: "Schedule message" }).click();
  await expect(dialog).toBeHidden();
  await expect(composer.getByRole("status").filter({ hasText: /Scheduled for/ })).toBeVisible();
  await expect(composer.getByRole("textbox").first()).toHaveValue("");

  // The second device lists it without a reload (FR-42, live updates).
  const pending = mayaPhone.page.getByRole("table", { name: "Scheduled messages" });
  await expectLive(mayaPhone.page, async () => {
    await expect(pending.getByRole("rowheader", { name: "Changelog is drafted; I'll post the link at standup." })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await mayaPhone.page.getByRole("button", { name: /^Actions for Changelog is drafted/ }).click();
  await expect(mayaPhone.page.getByRole("menuitem", { name: "Open Release checklist" })).toHaveAttribute("href", path);
  await mayaPhone.page.keyboard.press("Escape");
  expect(await mayaPhone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Its time comes: the sweep posts it (or Send now, without the run secret).
  const item = await prisma.scheduledMessage.findFirstOrThrow({ where: { authorId: maya.id, discussionId: discussion.id } });
  await prisma.scheduledMessage.update({ where: { id: item.id }, data: { sendAt: new Date(Date.now() - 1_000) } });
  if (!(await runSweep(maya.page))) {
    await maya.page.goto("/scheduled");
    await chooseRowAction(maya.page, "Changelog is drafted; I'll post the link at standup.", "Send now");
    await maya.page.getByRole("dialog", { name: "Send this message now?" }).getByRole("button", { name: "Send now" }).click();
  }

  // Sam sees the reply arrive, as Maya's; Maya's list empties, live.
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("Changelog is drafted; I'll post the link at standup.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expectLive(mayaPhone.page, async () => {
    await expect(mayaPhone.page.getByText("Nothing scheduled. Use Send later next to Send.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const posted = await prisma.comment.findFirstOrThrow({ where: { discussionId: discussion.id, body: { startsWith: "Changelog is drafted" } } });
  expect(posted.authorId).toBe(maya.id);
  expect((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("SENT");
});

test("reminders: Remind me on a discussion, listed live, then due in Needs you until Done", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Vendor contract renewal", body: "The current contract ends in March." } });

  // Sam's second device keeps Reminders open.
  const samPhone = await signInAgain(browser, sam);
  await samPhone.page.setViewportSize({ width: 390, height: 844 });
  await samPhone.page.goto("/scheduled/reminders");
  await expect(samPhone.page.getByText("No reminders. Choose Remind me on any message, reply or decision.")).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(samPhone.page);

  await sam.page.goto(`/workspace/${workspace.id}/discussions/${discussion.id}`);
  await sam.page.getByRole("button", { name: "Remind me", exact: true }).click();
  const dialog = sam.page.getByRole("dialog", { name: "Remind me" });
  await dialog.getByRole("radio", { name: /In 20 minutes/ }).check();
  await dialog.getByLabel("Note (optional)").fill("Ask legal about the renewal terms");
  await dialog.getByRole("button", { name: "Set reminder" }).click();
  const confirmation = sam.page.getByRole("dialog", { name: "Reminder set" });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Done", exact: true }).click();
  await expect(confirmation).toBeHidden();

  const upcoming = samPhone.page.getByRole("table", { name: "Upcoming reminders" });
  await expectLive(samPhone.page, async () => {
    await expect(upcoming.getByText("Ask legal about the renewal terms")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await samPhone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Maya never sees Sam's reminder.
  await maya.page.goto("/scheduled/reminders");
  await expect(maya.page.getByText("No reminders. Choose Remind me on any message, reply or decision.")).toBeVisible();

  // It comes due while Sam has Home open.
  await sam.page.goto("/workspace");
  await waitUntilLive(sam.page);
  const reminder = await prisma.reminder.findFirstOrThrow({ where: { userId: sam.id, discussionId: discussion.id } });
  await prisma.reminder.update({ where: { id: reminder.id }, data: { remindAt: new Date(Date.now() - 1_000) } });
  if (!(await runSweep(sam.page))) {
    // Without the run secret the runner cannot be reached from here; fire it as the runner would.
    await prisma.reminder.update({ where: { id: reminder.id }, data: { status: "FIRED", firedAt: new Date() } });
    await sam.page.reload();
  }
  const needs = sam.page.getByRole("list", { name: "Needs you" });
  await expect(needs.getByText("Ask legal about the renewal terms")).toBeVisible({ timeout: 15_000 });
  await expectLive(samPhone.page, async () => {
    await expect(samPhone.page.getByRole("table", { name: "Due reminders" }).getByText("Ask legal about the renewal terms")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(needs.getByRole("button", { name: "Snooze reminder: Ask legal about the renewal terms" })).toBeVisible();
  await needs.getByRole("button", { name: "Mark reminder done: Ask legal about the renewal terms" }).click();
  await expect(needs.getByText("Ask legal about the renewal terms")).toHaveCount(0);
  await expectLive(samPhone.page, async () => {
    await expect(samPhone.page.getByText("No reminders. Choose Remind me on any message, reply or decision.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect((await prisma.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("DONE");
});
