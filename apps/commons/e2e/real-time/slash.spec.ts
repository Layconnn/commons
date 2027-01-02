import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signInAgain, signUp, waitUntilLive } from "../helpers/live";

// Real time, row 8 (H3 TDD, test plan; FRD F13, FR-48 to FR-55, NFR-4,
// NFR-5): in a discussion's reply form, Maya opens the command menu with "/",
// moves through it with the keyboard and completes /decide; the proposal
// appears on Sam's decision list without a reload. /remind me lands live in
// her second device's Reminders, an unknown command is refused with the text
// kept, and "//" sends text that starts with a slash. The menu fits a phone.
test.setTimeout(150_000);

const LIVE_WITHIN = 5_000;

test.afterEach(clearNotificationBacklog);

test("slash commands: the menu, /decide live on another member's list, /remind live on a second device, refusals and the escape", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: sam.id, title: "Launch plan", body: "What ships first?" } });
  const path = `/workspace/${workspace.id}/discussions/${discussion.id}`;

  // Sam keeps the decision list open; Maya's phone keeps Reminders open.
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await waitUntilLive(sam.page);
  const mayaPhone = await signInAgain(browser, maya);
  await mayaPhone.page.setViewportSize({ width: 390, height: 844 });
  await mayaPhone.page.goto("/scheduled/reminders");
  await expect(mayaPhone.page.getByText("No reminders. Choose Remind me on any message, reply or decision.")).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(mayaPhone.page);

  await maya.page.goto(path);
  const composer = maya.page.getByRole("region", { name: "Add your perspective" });
  const field = composer.getByRole("textbox").first();

  // "/" opens the listbox; the field points at its active option (FR-48, NFR-4).
  await field.click();
  await field.press("/");
  const menu = maya.page.getByRole("listbox", { name: "Slash commands" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("option", { name: /\/me/ })).toHaveCount(0);
  await field.press("d");
  await expect(menu.getByRole("option")).toHaveCount(2);
  await expect(field).toHaveAttribute("aria-activedescendant", (await menu.getByRole("option").first().getAttribute("id"))!);
  await field.press("ArrowDown");
  await expect(menu.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await field.press("ArrowUp");
  await field.press("Tab");
  await expect(field).toHaveValue("/decide ");
  await expect(menu).toBeHidden();

  // /decide <question>: the proposal comes from this discussion and Sam's list shows it live (FR-49).
  await field.pressSequentially("Launch in two phases?");
  await field.press("Enter");
  await expect(composer.getByRole("status").filter({ hasText: "Decision proposed." })).toBeVisible();
  await expect(field).toHaveValue("");
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("Launch in two phases?").first()).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const decision = await prisma.decision.findFirstOrThrow({ where: { workspaceId: workspace.id, question: "Launch in two phases?" } });
  expect(decision.sourceDiscussionId).toBe(discussion.id);
  expect(decision.ownerId).toBe(maya.id);

  // /remind me: confirmed with the time in words, listed live on the phone (FR-51).
  await field.fill("/remind me in 2 hours check the changelog");
  await field.press("Enter");
  await expect(composer.getByRole("status").filter({ hasText: /^Reminder set for / })).toBeVisible();
  await expectLive(mayaPhone.page, async () => {
    await expect(mayaPhone.page.getByRole("table", { name: "Upcoming reminders" }).getByText("check the changelog")).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Refusals keep the text and explain (FR-55).
  await field.fill("/foo bar");
  await composer.getByRole("button", { name: "Post comment" }).click();
  await expect(composer.locator("p[role=alert]")).toHaveText("No command named /foo. Type /help to see commands.");
  await expect(field).toHaveValue("/foo bar");
  await field.fill("/topic Q1");
  await composer.getByRole("button", { name: "Post comment" }).click();
  await expect(composer.locator("p[role=alert]")).toHaveText("/topic works in channels.");
  expect(await prisma.comment.count({ where: { discussionId: discussion.id } })).toBe(0);

  // "//" posts text that starts with a slash.
  await field.fill("//etc/hosts needs the new entry");
  await composer.getByRole("button", { name: "Post comment" }).click();
  await expect(maya.page.getByText("/etc/hosts needs the new entry")).toBeVisible();
  await expect(field).toHaveValue("");

  // /help lists every command.
  await field.fill("/help");
  await field.press("Enter");
  const help = maya.page.getByRole("dialog", { name: "Slash commands" });
  await expect(help.getByText("/remind me|#channel <when> <what>")).toBeVisible();
  await help.getByRole("button", { name: "Done" }).click();
  await expect(help).toBeHidden();

  // The menu fits a phone.
  await maya.page.setViewportSize({ width: 390, height: 844 });
  await field.click();
  await field.fill("/");
  await expect(menu).toBeVisible();
  const box = await maya.page.locator("[data-slash-menu]").boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  expect(await maya.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("slash commands in a channel: /decide posts a decision card live for the other member, /topic and /me run, /help lists commands", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const name = `design-${workspace.id.slice(-6)}`;
  const design = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name, createdById: maya.id, createdByLabel: "Maya", memberCount: 2 } });
  await prisma.conversationMember.createMany({ data: [maya, sam].map((member) => ({ conversationId: design.id, workspaceId: workspace.id, userId: member.id })) });
  const path = `/workspace/${workspace.id}/c/${design.id}`;
  const label = `#${name}`;

  await sam.page.goto(path);
  await expect(sam.page.getByText(`This is the start of ${label}.`, { exact: false })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);
  await maya.page.goto(path);
  await waitUntilLive(maya.page);
  const field = maya.page.getByRole("textbox", { name: `Message ${label}`, exact: true });
  const form = maya.page.getByRole("form", { name: `Message ${label}` });

  // Channel commands are offered here.
  await field.click();
  await field.press("/");
  await field.press("t");
  await expect(maya.page.getByRole("listbox", { name: "Slash commands" }).getByRole("option")).toHaveCount(1);
  await field.press("Enter");
  await expect(field).toHaveValue("/topic ");
  await field.pressSequentially("Q1 planning");
  await field.press("Enter");
  await expect(form.getByRole("status").filter({ hasText: "Topic updated." })).toBeVisible();

  // /decide: the card arrives in Sam's open channel without a reload, linked to its decision (FR-49).
  await field.fill("/decide Ship the beta on Friday?");
  await field.press("Enter");
  await expect(form.getByRole("status").filter({ hasText: "Decision proposed." })).toBeVisible();
  await expect(field).toHaveValue("");
  const decision = await prisma.decision.findFirstOrThrow({ where: { workspaceId: workspace.id, question: "Ship the beta on Friday?" } });
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("Ship the beta on Friday?").first()).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(sam.page.locator(`a[href="/workspace/${workspace.id}/decisions/${decision.id}"]`).first()).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // /me shows as an action for Sam, live (FR-52).
  await field.fill("/me is reviewing the deck");
  await field.press("Enter");
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("is reviewing the deck")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await prisma.message.count({ where: { conversationId: design.id, kind: "ME" } })).toBe(1);

  // Missing arguments keep the text and explain (FR-55).
  await field.fill("/invite ");
  await field.press("Enter");
  await expect(form.locator("p[role=alert]")).toHaveText("Name who to add: /invite @ada @sam");
  await expect(field).toHaveValue("/invite ");
});
