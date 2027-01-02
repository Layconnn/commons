import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";

// Real time, row 4 (H3 FRD, F4; FR-11 to FR-15): a member starts a direct
// message from New message; it is created by the first message and appears in
// the other person's sidebar without a reload, while a third member's browser
// receives nothing about it (FR-66, NFR-2). A group is started and left, and
// the others' open conversation follows live. Message yourself and the members
// list's Message button work at phone width.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

// Records every live notice the page's local transport receives.
async function recordNotices(member: Member) {
  await member.context.addInitScript(() => {
    const recorded: string[] = [];
    (window as unknown as { __notices: string[] }).__notices = recorded;
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        this.addEventListener("message", (event) => recorded.push(String((event as MessageEvent).data)));
      }
    } as typeof EventSource;
  });
}

const notices = (page: Page) => page.evaluate(() => (window as unknown as { __notices?: string[] }).__notices ?? []);

const directNav = (page: Page) => page.getByRole("navigation", { name: "Direct messages", exact: true });

async function startConversation(page: Page, workspaceId: string, people: string[]) {
  await page.goto(`/workspace/${workspaceId}`);
  await page.getByRole("button", { name: "New message", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New message" });
  for (const name of people) await dialog.getByRole("checkbox", { name: new RegExp(`^${name}`) }).click();
  await dialog.getByRole("button", { name: people.length > 1 ? "Open group message" : "Open conversation" }).click();
  await expect(page).toHaveURL(/\/c\/new\?to=/);
}

async function sendFirstMessage(page: Page, label: string | RegExp, text: string) {
  const box = page.getByRole("textbox", typeof label === "string" ? { name: `Message ${label}`, exact: true } : { name: label });
  await box.fill(text);
  await box.press("Enter");
  await expect(page).toHaveURL(/\/c\/c[a-z0-9]+$/, { timeout: 15_000 });
  return page.url().split("/c/")[1]!;
}

test("a direct message is created by its first message and appears live for the other person only", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const lin = await signUp(browser, "Lin");
  const workspace = await sharedWorkspace(maya, sam, lin);
  await recordNotices(maya);
  await recordNotices(lin);

  for (const member of [maya, lin]) {
    await member.page.goto(`/workspace/${workspace.id}`);
    await waitUntilLive(member.page);
    await expect(member.page.getByText("Message a teammate, a small group, or yourself.")).toBeVisible();
  }

  await startConversation(sam.page, workspace.id, [maya.name]);
  await expect(sam.page.getByText(`This is the start of your conversation with ${maya.name}.`)).toBeVisible();
  // Nothing exists until the first message: Maya's sidebar is still empty.
  await expect(directNav(maya.page)).toHaveCount(0);
  const conversationId = await sendFirstMessage(sam.page, maya.name, "Hi Maya, got a minute?");
  await expect(sam.page.getByRole("heading", { name: maya.name, exact: true })).toBeVisible();

  await expectLive(maya.page, async () => {
    const link = directNav(maya.page).getByRole("link", { name: new RegExp(`^${sam.name}`) });
    await expect(link).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(link).toContainText("1 unread message");
    expect((await notices(maya.page)).some((data) => data.includes(conversationId))).toBe(true);
  });

  // A third member hears nothing about it and cannot open it.
  await lin.page.waitForTimeout(1_000);
  expect((await notices(lin.page)).some((data) => data.includes(conversationId))).toBe(false);
  await expect(directNav(lin.page)).toHaveCount(0);
  await lin.page.goto(`/workspace/${workspace.id}/c/${conversationId}`);
  await expect(lin.page.getByText("Conversation not found")).toBeVisible();

  // Opening it again goes to the same conversation, from either side.
  await startConversationExisting(maya.page, workspace.id, sam.name, conversationId);
});

async function startConversationExisting(page: Page, workspaceId: string, name: string, conversationId: string) {
  await page.goto(`/workspace/${workspaceId}`);
  await page.getByRole("button", { name: "New message", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New message" });
  await dialog.getByRole("checkbox", { name: new RegExp(`^${name}`) }).click();
  await dialog.getByRole("button", { name: "Open conversation" }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${conversationId}$`));
}

test("a group is started and left; the others' open conversation follows live", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const lin = await signUp(browser, "Lin");
  const workspace = await sharedWorkspace(maya, sam, lin);

  await startConversation(sam.page, workspace.id, [maya.name, lin.name]);
  const conversationId = await sendFirstMessage(sam.page, new RegExp(`^Message (${maya.name} and ${lin.name}|${lin.name} and ${maya.name})$`), "Plan for Friday?");

  await maya.page.goto(`/workspace/${workspace.id}/c/${conversationId}`);
  await waitUntilLive(maya.page);
  await expect(maya.page.getByText("3 people")).toBeVisible();

  await lin.page.goto(`/workspace/${workspace.id}/c/${conversationId}`);
  await lin.page.getByRole("button", { name: "Conversation options" }).click();
  await lin.page.getByRole("menuitem", { name: "Leave group" }).click();
  await lin.page.getByRole("dialog", { name: "Leave this group?" }).getByRole("button", { name: "Leave group" }).click();
  await expect(lin.page).toHaveURL(new RegExp(`/workspace/${workspace.id}$`));

  await expectLive(maya.page, async () => {
    await expect(maya.page.getByText("2 people")).toBeVisible({ timeout: LIVE_WITHIN });
  });
});

test("message yourself and the members list's Message button work at phone width", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  await maya.page.setViewportSize(PHONE);

  // Members: Message opens the draft with Sam (owners see the member list).
  await maya.page.goto(`/workspace/${workspace.id}/members`);
  await chooseRowAction(maya.page, sam.name, "Message");
  await expect(maya.page).toHaveURL(/\/c\/new\?to=/);
  await expect(maya.page.getByText(`This is the start of your conversation with ${sam.name}.`)).toBeVisible();
  const wide = await maya.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(wide).toBe(false);

  // Message yourself from the drawer's New message.
  await maya.page.goto(`/workspace/${workspace.id}`);
  await maya.page.getByRole("button", { name: "Open navigation" }).click();
  await maya.page.getByRole("button", { name: "New message", exact: true }).click();
  await maya.page.getByRole("dialog", { name: "New message" }).getByRole("button", { name: /\(you\)/ }).click();
  await expect(maya.page.getByText("Notes to self. Drafts, links and /remind me live here.")).toBeVisible();
  const conversationId = await sendFirstMessage(maya.page, `${maya.name} (you)`, "Remember the pricing survey");
  await expect(maya.page.getByRole("heading", { name: `${maya.name} (you)`, exact: true })).toBeVisible();
  await expect(maya.page.getByText("Notes to self", { exact: true })).toBeVisible();
  expect(conversationId).toMatch(/^c/);
});
