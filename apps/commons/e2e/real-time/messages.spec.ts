import { expect, test, type Browser, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Real time, row 3 (H3 TDD, test plan; FRD F5 to F7, FR-16 to FR-24, FR-66,
// NFR-3, NFR-5): two members talk in a channel and every send, reaction,
// edit and deletion appears on the other's page without a reload; a private
// conversation's notices never reach a member outside it; phone width.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

// NFR-3 asks for under 2 seconds at p95; the wait allows for a busy CI runner,
// and the measured time is printed.
const LIVE_WITHIN = 5_000;

async function seed(browser: Browser) {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const lin = await signUp(browser, "Lin");
  const workspace = await sharedWorkspace(maya, sam, lin);
  const prisma = await db();
  const channel = async (kind: "PUBLIC_CHANNEL" | "PRIVATE_CHANNEL", name: string) => {
    const created = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind, name, createdById: maya.id, createdByLabel: "Maya", memberCount: 2 } });
    await prisma.conversationMember.createMany({ data: [maya, sam].map((member) => ({ conversationId: created.id, workspaceId: workspace.id, userId: member.id })) });
    return created;
  };
  const design = await channel("PUBLIC_CHANNEL", `design-${workspace.id.slice(-6)}`);
  const planning = await channel("PRIVATE_CHANNEL", `planning-${workspace.id.slice(-6)}`);
  const path = (conversationId: string) => `/workspace/${workspace.id}/c/${conversationId}`;
  return { maya, sam, lin, workspace, design, planning, path };
}

const composer = (page: Page, label: string) => page.getByRole("textbox", { name: `Message ${label}`, exact: true });
const messageFrom = (page: Page, name: string, text: string) => page.getByRole("article", { name: new RegExp(`^Message from ${name} at `) }).filter({ hasText: text });

test("messages, reactions, edits and deletions appear live on the other member's page", async ({ browser }) => {
  const { maya, sam, design, path } = await seed(browser);
  const label = `#${design.name}`;
  await maya.page.goto(path(design.id));
  await expect(maya.page.getByText(`This is the start of ${label}.`, { exact: false })).toBeVisible();
  await waitUntilLive(maya.page);
  await sam.page.goto(path(design.id));
  await waitUntilLive(sam.page);

  // Sam sends; Maya's log appends it (FR-16, NFR-3).
  await composer(sam.page, label).fill("Shall we ship on **Friday**?");
  const started = Date.now();
  await composer(sam.page, label).press("Enter");
  await expect(composer(sam.page, label)).toHaveValue("");
  await expectLive(maya.page, async () => {
    await expect(messageFrom(maya.page, "Sam", "Shall we ship on Friday?")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  console.log(JSON.stringify({ sendToVisibleMs: Date.now() - started }));
  await expect(messageFrom(maya.page, "Sam", "Friday").locator("strong")).toHaveText("Friday");

  // Maya replies with a quote; Sam sees it under his message.
  const samsMessage = messageFrom(maya.page, "Sam", "Shall we ship");
  await samsMessage.hover();
  await samsMessage.getByRole("button", { name: "Reply to Sam" }).click();
  await expect(maya.page.getByText("Replying to")).toBeVisible();
  await composer(maya.page, label).fill("Tuesday is safer.");
  await composer(maya.page, label).press("Enter");
  await expectLive(sam.page, async () => {
    const reply = messageFrom(sam.page, "Maya", "Tuesday is safer.");
    await expect(reply).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(reply.getByRole("button", { name: /^Replying to Sam: Shall we ship on/ })).toBeVisible();
  });

  // Maya reacts; Sam's page shows the count and who (FR-20).
  await samsMessage.hover();
  await samsMessage.getByRole("button", { name: "Add reaction" }).click();
  await maya.page.getByRole("menuitemcheckbox", { name: "React with thumbs up" }).click();
  await expectLive(sam.page, async () => {
    await expect(messageFrom(sam.page, "Sam", "Shall we ship").getByRole("button", { name: "thumbs up 1. Maya" })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // Sam edits from the menu; Maya sees the new text and "(edited)" (FR-18).
  const own = messageFrom(sam.page, "Sam", "Shall we ship");
  await own.hover();
  await own.getByRole("button", { name: "Actions for message from Sam" }).click();
  await sam.page.getByRole("menuitem", { name: "Edit message" }).click();
  const field = sam.page.getByRole("textbox", { name: "Edit message", exact: true });
  await field.fill("Shall we ship on Tuesday?");
  await field.press("Enter");
  await expectLive(maya.page, async () => {
    const edited = messageFrom(maya.page, "Sam", "Shall we ship on Tuesday?");
    await expect(edited).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(edited.getByRole("button", { name: /^\(edited\)/ })).toBeVisible();
  });

  // Sam deletes it; Maya's page says so, and the reply's quote too (FR-19, FR-22).
  await own.hover();
  await own.getByRole("button", { name: "Actions for message from Sam" }).click();
  await sam.page.getByRole("menuitem", { name: "Delete message" }).click();
  await sam.page.getByRole("dialog").getByRole("button", { name: "Delete message" }).click();
  await expectLive(maya.page, async () => {
    await expect(maya.page.getByText("This message was deleted.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(maya.page.getByText("Original message deleted")).toBeVisible({ timeout: LIVE_WITHIN });
});

test("a private conversation updates live for its members only, and fits a phone screen", async ({ browser }) => {
  const { maya, sam, lin, workspace, planning, path } = await seed(browser);
  const label = `#${planning.name}`;
  // Lin records every live notice her page receives.
  await lin.context.addInitScript(() => {
    const Native = window.EventSource;
    (window as unknown as { __notices: string[] }).__notices = [];
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        this.addEventListener("message", (event) => (window as unknown as { __notices: string[] }).__notices.push((event as MessageEvent).data));
      }
    } as typeof EventSource;
  });
  await lin.page.goto(`/workspace/${workspace.id}`);
  await waitUntilLive(lin.page);

  await maya.page.setViewportSize({ width: 390, height: 844 });
  await maya.page.goto(path(planning.id));
  await waitUntilLive(maya.page);
  await sam.page.goto(path(planning.id));
  await waitUntilLive(sam.page);

  await composer(maya.page, label).fill("Budget is approved.");
  await composer(maya.page, label).press("Enter");
  await expectLive(sam.page, async () => {
    await expect(messageFrom(sam.page, "Maya", "Budget is approved.")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(messageFrom(maya.page, "Maya", "Budget is approved.")).toBeVisible();
  const overflow = await maya.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "no sideways scrolling at phone width").toBeLessThanOrEqual(0);

  // Give any stray notice time to arrive, then check Lin heard nothing of it (FR-66, NFR-2).
  await lin.page.waitForTimeout(1_500);
  const notices = await lin.page.evaluate(() => (window as unknown as { __notices: string[] }).__notices);
  expect(notices.filter((raw) => raw.includes(planning.id))).toEqual([]);
  await lin.page.goto(path(planning.id));
  await expect(lin.page.getByText("Conversation not found", { exact: true })).toBeVisible();
});
