import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Guests, H7 row 4 (TDD, test plan; FRD F4, FR-20 to FR-26, FR-76): the owner
// invites someone from outside to one channel, who joins by the link, posts,
// and is labelled; then things are shared and unshared while the guest's page
// is open, each arriving there without a reload. Phone width, and both themes.
test.setTimeout(420_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const composer = (page: Page, label: string) => page.getByRole("textbox", { name: `Message ${label}`, exact: true });

async function seed(browser: Browser) {
  const olu = await signUp(browser, "Olu");
  const gus = await signUp(browser, "Gus");
  const workspace = await sharedWorkspace(olu);
  const prisma = await db();
  const unique = workspace.id.slice(-6);
  const channel = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name: `launch-${unique}`, createdById: olu.id, createdByLabel: "Olu", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: workspace.id, userId: olu.id } });
  const page = await prisma.page.create({ data: { workspaceId: workspace.id, position: "a0", title: `Press kit ${unique}`, createdById: olu.id, createdByLabel: "Olu", ownerId: olu.id, lastEditedAt: new Date(), lastEditedById: olu.id, lastEditedLabel: "Olu" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: olu.id, title: "Vendor talks", body: "Which one?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: olu.id, createdByLabel: "Olu",
      question: `Which vendor for ${unique}?`, outcome: "The small one.", rationale: "They answer the phone.", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID(),
    },
  });
  return { olu, gus, workspace, channel, page, decision, base: `/workspace/${workspace.id}` };
}

async function audit(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.addScriptTag({ path: axeSource });
    const violations = await page.evaluate(async () => {
      type Result = { violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> };
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<Result> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${violation.id} at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
    });
    expect(violations, colorScheme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null, reducedMotion: null });
}

test("DIAG first words", async ({ browser }) => {
  const { olu, gus, channel, page, decision, base } = await seed(browser);
  const label = `#${channel.name}`;

  // The owner invites Gus to one channel and copies the link (F4.1).
  await olu.page.goto(`${base}/settings/guests`);
  await expect(olu.page.getByText("No guests. Invite someone from outside", { exact: false })).toBeVisible();
  await olu.page.getByRole("button", { name: "Invite a guest" }).click();
  const invite = olu.page.getByRole("dialog", { name: "Invite a guest" });
  await invite.getByRole("textbox", { name: "Email or username" }).fill(gus.username);
  await invite.getByRole("textbox", { name: "What to share" }).fill("launch");
  await invite.getByRole("button", { name: `Share ${channel.name}`, exact: true }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  const ready = olu.page.getByRole("dialog", { name: "Invite ready" });
  const url = await ready.getByRole("textbox", { name: "Invite link" }).inputValue();
  await ready.getByRole("button", { name: "Done" }).click();
  await expect(olu.page.getByText(`@${gus.username}`, { exact: true })).toBeVisible();
  await waitUntilLive(olu.page);

  // Gus joins, and the Guests page shows him without a reload.
  await gus.page.goto(new URL(url).pathname);
  await expect(gus.page.getByText(/You will join as a guest/)).toBeVisible();
  await gus.page.getByRole("button", { name: /^Join / }).click();
  await expect(gus.page).toHaveURL(new RegExp(`${base}/shared$`), { timeout: 20_000 });
  await expect(gus.page.getByRole("heading", { level: 1, name: "Shared with you" })).toBeVisible();
  await expect(gus.page.getByRole("region", { name: "Channels" }).getByRole("link")).toHaveCount(1);
  await expectLive(olu.page, async () => {
    await expect(olu.page.getByRole("row", { name: /Gus/ })).toContainText(label, { timeout: LIVE_WITHIN });
  });

  await gus.page.addInitScript(() => {
    const log: string[] = []; (window as unknown as { __log: string[] }).__log = log;
    const name = (n: unknown) => n instanceof HTMLElement ? `${n.tagName}#${n.id}.${(n.getAttribute("aria-label") ?? "").slice(0, 30)}` : String(n);
    const at = () => Math.round(performance.now());
    for (const type of ["focusin", "focusout", "input", "beforeinput", "change", "keydown", "submit", "reset"]) document.addEventListener(type, (e) => log.push(`${at()} ${type} ${name(e.target)} -> ${name((e as FocusEvent).relatedTarget)} value=${JSON.stringify((e.target as HTMLTextAreaElement).value ?? null)}`), true);
    for (const method of ["focus", "blur"] as const) { const old = HTMLElement.prototype[method]; HTMLElement.prototype[method] = function (this: HTMLElement, ...args: []) { log.push(`${at()} CALL ${method} ${name(this)} ${(new Error().stack ?? "").split("\n").slice(2, 7).map((l) => l.trim().replace(/http:\/\/[^/]+\/_next\/static\/chunks\//, "")).join(" < ")}`); return old.apply(this, args); }; }
    const d = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!;
    Object.defineProperty(HTMLTextAreaElement.prototype, "value", { ...d, set(v) { if (v !== d.get!.call(this)) log.push(`${at()} SET value ${JSON.stringify(d.get!.call(this))} to ${JSON.stringify(v)} ${(new Error().stack ?? "").split("\n").slice(2, 9).map((l) => l.trim().replace(/http:\/\/[^/]+\/_next\/static\/chunks\//, "")).join(" < ")}`); d.set!.call(this, v); } });
    const watch = () => new MutationObserver((records) => { for (const r of records) { for (const n of r.removedNodes) if (n instanceof HTMLElement && (n.querySelector("textarea") || n.tagName === "TEXTAREA")) log.push(`${at()} REMOVED ${name(n)}`); for (const n of r.addedNodes) if (n instanceof HTMLElement && (n.querySelector("textarea") || n.tagName === "TEXTAREA")) log.push(`${at()} ADDED ${name(n)}`); if (r.type === "attributes" && (r.target as Element).querySelector?.("textarea")) log.push(`${at()} ATTR ${r.attributeName} ${name(r.target)} ${(r.target as Element).getAttribute(r.attributeName!)}`); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "hidden", "inert", "disabled"] });
    watch();
  });
  await gus.page.setViewportSize({ width: 390, height: 844 });
  let lost = 0;
  for (let run = 0; run < 40; run += 1) {
    await gus.page.goto(`${base}/c/${channel.id}`);
    const field = composer(gus.page, label);
    await field.fill(`Words ${run}`);
    const after = await gus.page.evaluate(() => [document.activeElement?.tagName, document.querySelector("textarea")?.value, Math.round(performance.now())]);
    await gus.page.waitForTimeout(run % 2 ? 0 : 60);
    await field.press("Enter");
    const shown = await gus.page.getByRole("article").filter({ hasText: `Words ${run}` }).first().waitFor({ timeout: 2500 }).then(() => true, () => false);
    if (!shown) lost += 1;
    if (!shown || run === 0) console.log(`DIAG run ${run} ${shown ? "ok" : "LOST"} after=${JSON.stringify(after)}\n${(await gus.page.evaluate(() => (window as unknown as { __log: string[] }).__log)).slice(0, 60).map((l) => `DIAG   ${l.slice(0, 900)}`).join("\n")}`);
  }
  console.log(`DIAG lost ${lost} of 40`);
});
