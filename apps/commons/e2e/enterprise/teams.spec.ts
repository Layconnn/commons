import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Teams, row 2 (H7 TDD, test plan; FRD F2, FR-7 to FR-13): Maya makes a team
// and puts it in a private channel; Sam watches the directory and his sidebar
// while she adds him, and the team and the channel both appear without a
// reload. Sam mentions @platform from the composer and it reads as a mention
// for Maya; the team owns a decision, which shows on its page; removing Sam
// takes the channel away; and the team page works at phone width. Who a
// mention notifies is covered by teams.integration.test.mjs (no notification
// worker runs here).
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const sidebarChannels = (page: Page) => page.getByRole("navigation", { name: "Channels", exact: true });
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("a person added to a team joins its private channel live, @team is a mention, and the team shows what it owns", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const base = `/workspace/${workspace.id}`;
  const prisma = await db();
  const channel = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PRIVATE_CHANNEL", name: "launch-room", createdById: maya.id, createdByLabel: "Maya", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: workspace.id, userId: maya.id } });

  // Sam watches the directory; only managers can make a team.
  await sam.page.goto(`${base}/teams`);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByText("No teams yet.", { exact: true })).toBeVisible();
  await expect(sam.page.getByRole("button", { name: "New team" })).toHaveCount(0);

  // Maya makes it from the sidebar's Teams page; the handle follows the name.
  await maya.page.goto(base);
  await maya.page.getByRole("link", { name: "Teams", exact: true }).first().click();
  await expect(maya.page.getByRole("heading", { level: 1, name: "Teams", exact: true })).toBeVisible();
  await maya.page.getByRole("button", { name: "New team" }).click();
  const dialog = maya.page.getByRole("dialog", { name: "New team" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Platform Crew");
  await expect(dialog.getByRole("textbox", { name: "Handle", exact: true })).toHaveValue("platform-crew");
  await dialog.getByRole("button", { name: "Create team" }).click();
  await expect(maya.page).toHaveURL(new RegExp(`${base}/teams/platform-crew$`), { timeout: 15_000 });
  await expect(maya.page.getByRole("heading", { level: 1, name: "Platform Crew" })).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: "Platform Crew", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The team goes into the private channel, which Sam knows nothing about.
  await maya.page.getByRole("tab", { name: "Channels", exact: true }).click();
  await maya.page.getByRole("combobox", { name: "Channel", exact: true }).selectOption({ label: "#launch-room" });
  await maya.page.getByRole("button", { name: "Add to channel" }).click();
  await expect(maya.page.getByRole("table", { name: "Channels this team is in" })).toContainText("launch-room");
  await expect(sidebarChannels(sam.page).getByRole("link", { name: /^launch-room/ })).toHaveCount(0);

  // Maya adds Sam to the team: the channel joins his sidebar.
  await maya.page.getByRole("tab", { name: "Members", exact: true }).click();
  await maya.page.getByRole("button", { name: "Add people" }).click();
  const adding = maya.page.getByRole("dialog", { name: "Add people to Platform Crew" });
  await adding.getByRole("textbox", { name: "Find people" }).fill("sam");
  await adding.getByRole("list", { name: "Members" }).getByRole("button", { name: new RegExp(sam.username) }).click();
  await adding.getByRole("button", { name: "Add 1 person" }).click();
  await expect(maya.page.getByRole("table", { name: "Team members" })).toContainText("Sam");
  await expectLive(sam.page, async () => {
    await expect(sidebarChannels(sam.page).getByRole("link", { name: /^launch-room/ })).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(sam.page.getByText("Your team", { exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam mentions the team from the composer; Maya sees a mention, live.
  await maya.page.goto(`${base}/c/${channel.id}`);
  await waitUntilLive(maya.page);
  await sam.page.goto(`${base}/c/${channel.id}`);
  await waitUntilLive(sam.page);
  const composer = sam.page.getByRole("textbox", { name: /^Message/ }).first();
  await composer.click();
  await composer.pressSequentially("Morning @platform-c");
  await sam.page.getByRole("option", { name: /@platform-crew/ }).click();
  await expect(composer).toHaveValue(/@platform-crew/);
  await composer.press("Enter");
  await expectLive(maya.page, async () => {
    await expect(maya.page.locator(".mention", { hasText: "@platform-crew" })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await maya.page.getByRole("button", { name: /Show people$/ }).click();
  await expect(maya.page.getByRole("table", { name: "People in this channel" })).toContainText("via @platform-crew");
  await maya.page.keyboard.press("Escape");

  // A decision the team owns shows on its page, which Sam has open on a phone.
  const team = await prisma.team.findFirstOrThrow({ where: { workspaceId: workspace.id, handle: "platform-crew" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Database", body: "Which one?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id, question: "Which database should we run?", outcome: "PostgreSQL", rationale: "One to run.",
      status: "PROPOSED", idempotencyKey: `teams-${team.id}`,
    },
  });
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(`${base}/teams/platform-crew`);
  await waitUntilLive(sam.page);
  await sam.page.getByRole("tab", { name: "Decisions", exact: true }).click();
  await expect(sam.page.getByText("No decisions here.", { exact: true })).toBeVisible();
  expect(await noHorizontalScroll(sam.page)).toBe(true);
  await maya.page.goto(`${base}/decisions/${decision.id}`);
  await maya.page.getByRole("combobox", { name: "Choose the team that owns this decision" }).selectOption(team.id);
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: "Which database should we run?", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Out of the team, out of the channel it brought him into.
  await maya.page.goto(`${base}/teams/platform-crew`);
  await chooseRowAction(maya.page, "Sam", "Remove from team");
  await maya.page.getByRole("dialog", { name: "Remove Sam from Platform Crew?" }).getByRole("button", { name: "Remove from team", exact: true }).click();
  await expect(maya.page.getByRole("button", { name: "Actions for Sam", exact: true })).toHaveCount(0);
  await expect.poll(() => prisma.conversationMember.count({ where: { conversationId: channel.id, userId: sam.id } })).toBe(0);
  await sam.page.goto(`${base}/c/${channel.id}`);
  await expect(sam.page.getByText("launch-room", { exact: true })).toHaveCount(0);

  await maya.context.close();
  await sam.context.close();
});
