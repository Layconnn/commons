import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive, type Member } from "../helpers/live";

// Knowledge, row 9 (H4 FRD, F8; FR-52 to FR-58, NFR-3, NFR-4): Maya and
// Sam edit one page in two browsers on the local live driver. Each sees the
// other in "who is here", with editing or viewing in words; they type in the
// same paragraph and both copies converge, Maya's words reaching Sam within
// a second or so; Sam sees Maya's caret with her name (hidden from assistive
// technology); Sam goes offline, keeps typing, and both sides sync when he is
// back; the page turns Locked and Sam's editor goes read-only with "You can
// now only read this page."; it turns Private and Sam's page closes with
// "You no longer have access to this page."; and with his live connection
// blocked, Sam's page says live editing is limited and still gets Maya's
// changes by polling, without cursors.
test.setTimeout(240_000);
test.afterEach(clearNotificationBacklog);

// Who is here and access changes: within 5 seconds (FR-53, FR-57).
const PRESENCE_WITHIN = 5_000;
// Polling: every 4 seconds plus the sender's batching (FR-58).
const POLL_WITHIN = 15_000;

const editorOf = (page: Page) => page.getByRole("textbox", { name: "Page content", exact: true });
// The document's text, one line per block, without collaborators' carets:
// each caret is a decoration widget (name label and word joiners) drawn at
// that person's position, so it sits at a different place in each browser
// and isn't part of the document (FR-52 compares the documents).
const documentText = (page: Page) => editorOf(page).evaluate((editor) => {
  const copy = editor.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".page-caret, .ProseMirror-yjs-cursor").forEach((caret) => caret.remove());
  return Array.from(copy.children, (block) => block.textContent ?? "").join("\n");
});
const whoIsHere = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}.* is here\\. Show who is here$`) });

// The page view opens pages once row 2's page.get and row 3's editor are on dev.
// Row 2's page view (its header's h1) can arrive before row 3's editor.
async function openPage(member: Member, href: string) {
  await member.page.goto(href);
  const waiting = member.page.getByText("Pages are on their way");
  const ready = editorOf(member.page).or(waiting).or(member.page.getByRole("heading", { level: 1 }));
  await expect(ready.first()).toBeVisible({ timeout: 30_000 });
  if (await waiting.isVisible()) return false;
  return editorOf(member.page).waitFor({ timeout: 10_000 }).then(() => true, () => false);
}

// A tRPC mutation from the member's browser, as the app sends it.
async function mutate(page: Page, path: string, input: unknown) {
  return page.evaluate(async ({ path, input }) => {
    const response = await fetch(`/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": sessionStorage.getItem("csrf_token") ?? "" },
      body: JSON.stringify({ json: input }),
    });
    return response.status;
  }, { path, input });
}

test("collaborative editing: who is here, the same paragraph, cursors, offline, losing access and the polling fallback", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  // Pages are created in the database here; the Pages row covers creating them.
  const plan = await prisma.page.create({
    data: { workspaceId: workspace.id, position: `c${Math.random().toString(36).slice(2, 8)}`, title: "Launch plan", createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id },
  });
  const href = `/workspace/${workspace.id}/pages/${plan.id}`;

  test.skip(!(await openPage(maya, href)), "page.get (Pages) and the editor arrive with rows 2 and 3; the collaboration features show inside them");
  await waitUntilLive(maya.page);
  await openPage(sam, href);
  await waitUntilLive(sam.page);
  const mayaEditor = editorOf(maya.page);
  const samEditor = editorOf(sam.page);

  // FR-53: each sees the other, editing, in words.
  await expect(whoIsHere(maya.page, sam.name)).toBeVisible({ timeout: PRESENCE_WITHIN });
  await expect(whoIsHere(sam.page, maya.name)).toBeVisible({ timeout: PRESENCE_WITHIN });
  await whoIsHere(maya.page, sam.name).click();
  const people = maya.page.getByRole("list", { name: "People on this page" });
  await expect(people.getByRole("listitem")).toHaveCount(1);
  await expect(people.getByRole("listitem").first()).toContainText(sam.name);
  await expect(people.getByRole("listitem").first()).toContainText("editing");
  await maya.page.keyboard.press("Escape");
  await expect(people).toBeHidden();

  // FR-52: one paragraph, both typing; both copies end the same, nothing lost.
  await mayaEditor.click();
  await maya.page.keyboard.type("Alpha beta.");
  await expect(samEditor).toContainText("Alpha beta.", { timeout: PRESENCE_WITHIN });
  await samEditor.click();
  await sam.page.keyboard.press("End");
  await Promise.all([
    maya.page.keyboard.type(" Maya was here.", { delay: 20 }),
    sam.page.keyboard.type(" Sam too.", { delay: 20 }),
  ]);
  await expect(async () => {
    const [mine, his] = await Promise.all([documentText(maya.page), documentText(sam.page)]);
    expect(mine).toBe(his);
    expect(mine).toContain("Maya was here.");
    expect(mine).toContain("Sam too.");
  }).toPass({ timeout: PRESENCE_WITHIN });

  // Remote keystroke to screen, with the local driver (NFR-3).
  const token = `Q${Date.now().toString(36)}`;
  const sentAt = Date.now();
  await maya.page.keyboard.type(` ${token}`);
  await expectLive(sam.page, async () => {
    await expect(samEditor).toContainText(token, { timeout: PRESENCE_WITHIN });
  });
  const latency = Date.now() - sentAt;
  test.info().annotations.push({ type: "remote keystroke", description: `${latency} ms` });
  expect(latency).toBeLessThan(2_500);

  // FR-54: Maya's caret in Sam's editor, named, hidden from assistive technology.
  const caret = samEditor.locator(`.page-caret[data-caret-user="${maya.name}"]`);
  await expect(caret).toHaveCount(1, { timeout: PRESENCE_WITHIN });
  await expect(caret).toHaveAttribute("aria-hidden", "true");
  await expect(caret).toContainText(maya.name);

  // FR-55: Sam offline keeps typing; Maya too; both sync when he is back.
  await sam.context.setOffline(true);
  await sam.page.keyboard.type(" Written offline.");
  // The save state shows it, and the editor also announces it politely (FR-21).
  await expect(sam.page.locator('[data-save-state="offline"]').getByText("Offline. Changes are kept in this tab.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(sam.page.getByRole("status").filter({ hasText: /^Offline\. Changes are kept in this tab\.$/ })).toHaveCount(1);
  await maya.page.keyboard.type(" Meanwhile online.");
  await sam.context.setOffline(false);
  await expect(async () => {
    const [mine, his] = await Promise.all([documentText(maya.page), documentText(sam.page)]);
    expect(his).toBe(mine);
    expect(mine).toContain("Written offline.");
    expect(mine).toContain("Meanwhile online.");
  }).toPass({ timeout: 30_000 });
  // The editor's save state (the sidebar has a "Saved" link too).
  await expect(sam.page.locator('[data-save-state="saved"]')).toHaveText("Saved", { timeout: 20_000 });

  // FR-57: Locked, and Sam isn't a page editor: read-only within 5 seconds.
  expect(await mutate(maya.page, "page.setAccess", { pageId: plan.id, access: "LOCKED" })).toBe(200);
  await expectLive(sam.page, async () => {
    // The notice above the page; a refused send can show and announce it in the save state too.
    await expect(sam.page.getByText("You can now only read this page.", { exact: true }).first()).toBeVisible({ timeout: PRESENCE_WITHIN });
    await expect(samEditor).toHaveAttribute("contenteditable", "false", { timeout: PRESENCE_WITHIN });
  });
  // The others see him viewing now.
  await whoIsHere(maya.page, sam.name).click();
  await expect(maya.page.getByRole("list", { name: "People on this page" }).getByRole("listitem").first()).toContainText("viewing", { timeout: PRESENCE_WITHIN });
  await maya.page.keyboard.press("Escape");

  // Private: Sam's page closes within 5 seconds and he stops receiving it.
  expect(await mutate(maya.page, "page.setAccess", { pageId: plan.id, access: "PRIVATE" })).toBe(200);
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("You no longer have access to this page.", { exact: true }).first()).toBeVisible({ timeout: PRESENCE_WITHIN });
  });
  await expect(samEditor).toHaveCount(0);
  await expect(whoIsHere(maya.page, sam.name)).toHaveCount(0, { timeout: 40_000 });
  await sam.page.goto(href);
  await expect(sam.page.getByText("Page not found", { exact: true })).toBeVisible();

  // FR-58: a shared page again; Sam's live connection is blocked. Changes
  // still arrive by polling, the page says so, and no cursors show.
  expect(await mutate(maya.page, "page.setAccess", { pageId: plan.id, access: "WORKSPACE" })).toBe(200);
  await sam.page.route("**/api/live/stream**", (route) => route.abort());
  await openPage(sam, href);
  await expect(sam.page.getByText("Live editing is limited. Changes from others appear within a few seconds.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await mayaEditor.click();
  await maya.page.keyboard.press("End");
  await maya.page.keyboard.type(" Polled in.");
  await expectLive(sam.page, async () => {
    await expect(editorOf(sam.page)).toContainText("Polled in.", { timeout: POLL_WITHIN });
  });
  await expect(editorOf(sam.page).locator(".page-caret")).toHaveCount(0);
  await expect(maya.page.getByText("Live editing is limited", { exact: false })).toHaveCount(0);
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await maya.context.close();
  await sam.context.close();
});

test("collaborative editing: a private page never opens for another member, and who is here fits a phone", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const created = (title: string, extra: Record<string, unknown> = {}) => prisma.page.create({
    data: { workspaceId: workspace.id, position: `d${Math.random().toString(36).slice(2, 8)}`, title, createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id, ...extra },
  });
  const notes = await created("Notes");
  const mine = await created("My drafts", { access: "PRIVATE" });
  const base = `/workspace/${workspace.id}/pages`;

  test.skip(!(await openPage(maya, `${base}/${mine.id}`)), "page.get (Pages) and the editor arrive with rows 2 and 3");
  await waitUntilLive(maya.page);
  // NFR-2: Sam can't open Maya's private page, nor its page channel.
  await sam.page.goto(`${base}/${mine.id}`);
  await expect(sam.page.getByText("Page not found", { exact: true })).toBeVisible({ timeout: 30_000 });
  const docs = await sam.page.evaluate(async (pageId) => {
    const input = encodeURIComponent(JSON.stringify({ json: { docs: [pageId] } }));
    const response = await fetch(`/api/trpc/live.token?input=${input}`);
    return (await response.json()) as { result?: { data?: { json?: { channels?: string[] } } } };
  }, mine.id);
  expect(docs.result?.data?.json?.channels ?? []).not.toContain(`doc:${mine.id}`);
  await expect(whoIsHere(maya.page, sam.name)).toHaveCount(0);

  // On a phone, who is here is a compact face pile that still names everyone.
  await sam.page.setViewportSize({ width: 390, height: 844 });
  await openPage(maya, `${base}/${notes.id}`);
  await openPage(sam, `${base}/${notes.id}`);
  await waitUntilLive(sam.page);
  const pile = whoIsHere(sam.page, maya.name);
  await expect(pile).toBeVisible({ timeout: PRESENCE_WITHIN });
  const box = await pile.boundingBox();
  expect(box && box.height >= 24 && box.width >= 24).toBe(true);
  await pile.click();
  await expect(sam.page.getByRole("list", { name: "People on this page" })).toContainText(maya.name);
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await maya.context.close();
  await sam.context.close();
});
