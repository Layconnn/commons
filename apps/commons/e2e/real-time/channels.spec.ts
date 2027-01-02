import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Real time, row 2 (H3 FRD, F1 to F3; FR-1 to FR-10, FR-28, FR-29, FR-66):
// a member creates a channel from the sidebar; a teammate's Browse page shows
// it live, they join it and it appears in their sidebar; a private channel
// never shows to someone outside it; the owner limits channel creation to
// managers and the teammate's Create button goes away live; messages are
// found in search; Cmd-K opens a channel; and Browse works at phone width.
test.setTimeout(150_000);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

const channels = (page: Page) => page.getByRole("navigation", { name: "Channels", exact: true });
const browseList = (page: Page) => page.getByRole("region", { name: "Channels", exact: true });

async function createChannel(page: Page, name: string, visibility: "Public" | "Private") {
  await page.getByRole("button", { name: "Add channel", exact: true }).click();
  await page.getByRole("menuitem", { name: "Create a channel" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a channel" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByRole("radio", { name: new RegExp(`^${visibility}`) }).check();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("channels: create, browse and join live, private channels stay private, the creation policy follows live, search and Cmd-K", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const base = `/workspace/${workspace.id}`;

  // Sam watches Browse while Maya creates a channel from the sidebar.
  await sam.page.goto(`${base}/channels`);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Channels" })).toBeVisible();
  await expect(sam.page.getByText("No public channels yet. Create one for a topic your team talks about often.")).toBeVisible();

  await maya.page.goto(base);
  await waitUntilLive(maya.page);
  await createChannel(maya.page, "Design Reviews", "Public");
  await expect(maya.page).toHaveURL(new RegExp(`${base}/c/[a-z0-9]+$`));
  const channelId = maya.page.url().split("/c/")[1]!;
  await expect(channels(maya.page).getByRole("link", { name: /^design-reviews/ })).toHaveAttribute("href", `${base}/c/${channelId}`);

  await expectLive(sam.page, async () => {
    await expect(browseList(sam.page).getByRole("link", { name: "design-reviews", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(browseList(sam.page)).toContainText("1 member");

  // Sam joins from Browse: the channel joins his sidebar, and Maya's count follows.
  await maya.page.goto(`${base}/channels`);
  await waitUntilLive(maya.page);
  await sam.page.getByRole("button", { name: "Join: #design-reviews" }).click();
  await sam.page.getByRole("dialog", { name: "Join #design-reviews?" }).getByRole("button", { name: "Join channel" }).click();
  await expect(sam.page.getByRole("dialog")).toHaveCount(0);
  await expect(browseList(sam.page)).toContainText("Joined");
  await expect(channels(sam.page).getByRole("link", { name: /^design-reviews/ })).toBeVisible();
  await expectLive(maya.page, async () => {
    await expect(browseList(maya.page)).toContainText("2 members", { timeout: LIVE_WITHIN });
  });
  const prisma = await db();
  const joined = await prisma.message.findFirst({ where: { conversationId: channelId, kind: "SYSTEM" }, select: { authorId: true, metadata: true } });
  expect(joined).toMatchObject({ authorId: sam.id, metadata: { action: "joined" } });

  // A private channel exists only for Maya: never in Sam's Browse or sidebar.
  await maya.page.goto(base);
  await createChannel(maya.page, "leads", "Private");
  await expect(maya.page).toHaveURL(new RegExp(`${base}/c/[a-z0-9]+`));
  await expect.poll(async () => (await prisma.conversation.findFirst({ where: { workspaceId: workspace.id, name: "leads" }, select: { kind: true } }))?.kind).toBe("PRIVATE_CHANNEL");
  await sam.page.goto(`${base}/channels`);
  await waitUntilLive(sam.page);
  await expect(browseList(sam.page).getByRole("link", { name: "design-reviews", exact: true })).toBeVisible();
  await expect(sam.page.getByText("leads", { exact: true })).toHaveCount(0);
  await expect(channels(sam.page).getByRole("link", { name: /^leads/ })).toHaveCount(0);

  // The owner limits creation to managers; Sam's Create button goes away live.
  await expect(sam.page.getByRole("button", { name: "Create a channel" })).toBeVisible();
  await maya.page.goto(`${base}/settings`);
  await maya.page.getByRole("radio", { name: /^Only managers/ }).check();
  await expect(maya.page.getByText("Saved. Everyone’s Add channel menu follows it.")).toBeVisible();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("button", { name: "Create a channel" })).toHaveCount(0, { timeout: LIVE_WITHIN });
  });
  await sam.page.getByRole("button", { name: "Add channel", exact: true }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Browse channels" })).toBeVisible();
  await expect(sam.page.getByRole("menuitem", { name: "Create a channel" })).toHaveCount(0);
  await sam.page.keyboard.press("Escape");

  // Messages are searchable where the searcher can see them (FR-28).
  const word = `quokka${randomUUID().replaceAll("-", "").slice(0, 6)}`;
  const leads = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: workspace.id, name: "leads" } });
  await prisma.message.create({ data: { workspaceId: workspace.id, conversationId: channelId, authorId: maya.id, authorLabel: "Maya", body: `Public ${word} notes` } });
  await prisma.message.create({ data: { workspaceId: workspace.id, conversationId: leads.id, authorId: maya.id, authorLabel: "Maya", body: `Private ${word} notes` } });
  await sam.page.goto(`/search?q=${word}`);
  const results = sam.page.getByRole("region", { name: "Search results" });
  await expect(results.getByRole("link", { name: "Message in #design-reviews" })).toBeVisible();
  await expect(results.getByRole("link", { name: "Message in #leads" })).toHaveCount(0);
  await expect(results.getByRole("status")).toHaveText("1 result");

  // Cmd-K lists channels you can see and opens one (FR-29).
  await sam.page.goto(`${base}/channels`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Channels" })).toBeVisible();
  const palette = sam.page.getByRole("dialog", { name: "Command palette" });
  // The shortcut listener attaches when the shell hydrates; a press that
  // lands before then is lost, so press again until the palette opens.
  await expect(async () => {
    if (!(await palette.isVisible())) await sam.page.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await palette.getByRole("combobox", { name: "Type a command or search" }).fill("design");
  await expect(palette.getByRole("option", { name: /#design-reviews/ })).toBeVisible();
  await expect(palette.getByRole("option", { name: /#leads/ })).toHaveCount(0);
  await palette.getByRole("option", { name: /#design-reviews/ }).click();
  await expect(sam.page).toHaveURL(`${base}/c/${channelId}`);

  await maya.context.close();
  await sam.context.close();
});

test("Browse channels works at phone width without sideways scrolling", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  const prisma = await db();
  const channel = await prisma.conversation.create({
    data: {
      workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name: `a-very-long-channel-name-for-small-screens-${randomUUID().slice(0, 8)}`,
      description: "A description far too long for one line on any screen, so it ends with an ellipsis and the row keeps the height of every other row.",
      createdByLabel: "Maya", createdById: maya.id, memberCount: 0,
    },
  });
  await maya.page.setViewportSize(PHONE);
  await maya.page.goto(`/workspace/${workspace.id}/channels`);
  const row = maya.page.getByRole("row", { name: /a-very-long-channel-name/ });
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height, "one line").toBeLessThan(64);
  const overflow = await maya.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await chooseRowAction(maya.page, `#${channel.name}`, "Join");
  await maya.page.getByRole("dialog", { name: /^Join #a-very-long/ }).getByRole("button", { name: "Join channel" }).click();
  await expect(browseList(maya.page)).toContainText("Joined");
  await maya.context.close();
});
