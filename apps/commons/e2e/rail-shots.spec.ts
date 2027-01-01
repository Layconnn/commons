// TEMPORARY: pictures and measures of the side menu and top bar. Removed before merge.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type BrowserContext, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "./helpers/live";
test.describe.configure({ retries: 0 });
test.setTimeout(600_000);
const OUT = "test-results-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const measure = () => {
  const r = (n: number) => Math.round(n * 10) / 10;
  const shown = (e?: Element | null) => (e && e.getBoundingClientRect().width > 0 ? e : null);
  const rail = shown(document.querySelector("aside[aria-label='Application sidebar']") ?? document.querySelector(".rail"));
  const within = (root: ParentNode | null, text: string) => root ? [...root.querySelectorAll("*")].filter((e) => e.children.length < 3 && (e.textContent ?? "").replace(/\s+/g, " ").trim().startsWith(text) && e.getBoundingClientRect().width > 1).at(-1) ?? null : null;
  const row = (text: string) => rail ? [...rail.querySelectorAll("a")].find((e) => (e.textContent ?? "").trim().startsWith(text)) ?? null : null;
  const crumbs = [...document.querySelectorAll("nav")].find((e) => e.getAttribute("aria-label") === "Breadcrumb") ?? [...document.querySelectorAll("a")].find((e) => e.textContent === "Decisions" && !e.closest(".rail"))?.parentElement;
  const picks: Record<string, Element | null | undefined> = {
    rail, mark: rail?.querySelector("svg"), name: within(rail, "Platform"), switch: within(rail, "Switch workspace"), search: within(rail, "Search or ask why")?.closest("button, a, div"), searchText: within(rail, "Search or ask why"), key: within(rail, "Ctrl K"),
    home: row("Home"), inbox: within(rail, "Inbox")?.closest("a, button"), saved: row("Saved"), discussions: row("Discussions"), decisions: row("Decisions"), members: row("Members"), settings: row("Settings"), user: within(rail, "Maya Okafor"), username: within(rail, "@") ?? within(rail, "maya"),
    bar: shown(document.querySelector("header > div:first-child")) ?? shown(document.querySelector(".bar")), barMark: (shown(document.querySelector("header > div:first-child")) ?? shown(document.querySelector(".bar")))?.querySelector("svg"),
    top: shown(document.querySelector("header > div:last-child")) ?? shown(crumbs?.parentElement), crumbs: shown(crumbs), h1: document.querySelector("h1"),
  };
  return Object.fromEntries(Object.entries(picks).map(([k, e]) => { if (!e) return [k, null]; const b = e.getBoundingClientRect(), c = getComputedStyle(e);
    return [k, { x: r(b.x), y: r(b.y), w: r(b.width), h: r(b.height), font: `${c.fontSize}/${c.lineHeight} ${c.fontWeight} ${c.fontFamily.split(",")[0]}`, color: c.color, bg: c.backgroundColor, pad: c.padding }]; }));
};
test("rail shots", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), gus = await signUp(browser, "Gus"), sam = await signUp(browser, "Sam");
  const prisma = await db();
  await prisma.user.update({ where: { id: maya.id }, data: { name: "Maya Okafor" } });
  await prisma.user.update({ where: { id: gus.id }, data: { name: "Gus Lind" } });
  await prisma.user.update({ where: { id: sam.id }, data: { name: "Sam Adeyemi" } });
  const ws = await sharedWorkspace(maya, sam);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform" } });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: gus.id, role: "GUEST" } as never });
  const channel = async (name: string, kind: string) => { const c = await prisma.conversation.create({ data: { workspaceId: ws.id, kind, name, createdById: maya.id, createdByLabel: "Maya Okafor", memberCount: 1 } as never }); await prisma.conversationMember.create({ data: { conversationId: c.id, workspaceId: ws.id, userId: maya.id } }); return c; };
  const dm = await prisma.conversation.create({ data: { workspaceId: ws.id, kind: "DIRECT", dmKey: [maya.id, sam.id].sort().join(","), createdById: maya.id, createdByLabel: "Maya Okafor", memberCount: 2, lastMessageAt: new Date() } as never });
  for (const userId of [maya.id, sam.id]) await prisma.conversationMember.create({ data: { conversationId: dm.id, workspaceId: ws.id, userId } });
  await prisma.message.create({ data: { conversationId: dm.id, workspaceId: ws.id, authorId: sam.id, authorLabel: "Sam Adeyemi", body: "Can you look at the restart plan?" } as never }).catch((error: Error) => console.log("message", error.message.slice(-300)));
  await prisma.savedView.create({ data: { userId: maya.id, workspaceId: ws.id, name: "Open proposals", page: "DECISIONS", query: "status=PROPOSED", position: 0 } });
  const launch = await channel("launch", "PUBLIC_CHANNEL"); await channel("incidents", "PRIVATE_CHANNEL");
  const pageRow = (title: string, position: string, parentId?: string) => prisma.page.create({ data: { workspaceId: ws.id, position, title, parentId, createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: "Maya Okafor" } as never });
  const kit = await pageRow("Runbooks", "a0"); await pageRow("Restart Redis", "a0", kit.id); await pageRow("Onboarding", "a1");
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "Where should sessions live?", body: "Which one?" } });
  const decision = await prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, question: "Sessions live in Redis", outcome: "We keep web sessions in the Redis instance we already run.", rationale: "Session reads happen on every request.", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID() } });
  for (const data of [{ kind: "CHANNEL", conversationId: launch.id }, { kind: "DECISION", decisionId: decision.id }]) await prisma.guestGrant.create({ data: { workspaceId: ws.id, userId: gus.id, access: "PARTICIPATE", grantedById: maya.id, ...data } as never }).catch((error: Error) => console.log("grant", error.message.slice(-300)));
  await prisma.conversationMember.create({ data: { conversationId: launch.id, workspaceId: ws.id, userId: gus.id } });
  // The lists of workspaces cached at sign-up last a minute.
  await maya.page.waitForTimeout(65_000);
  const base = `/workspace/${ws.id}`, out: Record<string, unknown> = {};
  const open = async (who: BrowserContext, url: string, w: number, h: number) => { const p = await who.newPage(); await p.setViewportSize({ width: w, height: h }); await p.goto(url); await p.mouse.move(700, 500); await p.locator("h1").first().waitFor({ timeout: 30_000 }).catch(() => undefined); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1200); return p; };
  const both = async (p: Page, name: string, w: number) => { for (const colorScheme of ["light", "dark"] as const) { await p.emulateMedia({ colorScheme, reducedMotion: "reduce" }); await p.waitForTimeout(350); await p.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png` }); } await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" }); };
  for (const [w, h] of SIZES) {
    const entry: Record<string, unknown> = {};
    for (const [name, who, url] of [["home", maya, "/workspace"], ["list", maya, `${base}/decisions?status=DECIDED`], ["decision", maya, `${base}/decisions/${decision.id}`], ["discussion", maya, `${base}/discussions/${discussion.id}`], ["channel", maya, `${base}/c/${launch.id}`], ["guest", gus, `${base}/shared`]] as const) {
      const p = await open(who.context, url, w, h); await both(p, name, w); await p.waitForTimeout(300);
      entry[name] = await p.evaluate(measure); entry[`${name}-extra`] = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight); entry[`${name}-sideways`] = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (w > 800 && name !== "home" && name !== "list" && name !== "channel" && name !== "discussion") { await p.locator("aside summary").first().click(); await both(p, `${name}-switcher`, w); await p.keyboard.press("Escape"); await p.locator("aside summary").last().click({ timeout: 3000 }).catch(() => undefined); await both(p, `${name}-account`, w); await p.keyboard.press("Escape"); }
      if (w > 800 && name === "list") {
        const rail = p.getByRole("complementary", { name: "Application sidebar" });
        await rail.getByRole("link", { name: "Create workspace" }).or(rail.getByRole("button", { name: "Create workspace" })).first().scrollIntoViewIfNeeded(); await both(p, "menu-end", w);
        for (const more of await rail.getByRole("button", { name: /^More / }).all()) await more.click(); await rail.getByRole("link", { name: "Home" }).scrollIntoViewIfNeeded(); await both(p, "menu-more-open", w);
        for (const more of await rail.getByRole("button", { name: /^More / }).all()) await more.click();
      }
      if (w < 801) { await p.getByRole("button", { name: /open navigation/i }).click({ timeout: 5000 }); await p.waitForTimeout(300); await both(p, `${name}-menu`, w); }
      if (w === 1440 && name === "decision") { await p.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 5000 }); await p.waitForTimeout(400); await both(p, "collapsed", w); await p.getByRole("button", { name: "Expand sidebar" }).click(); }
      await p.close();
    }
    const context = await browser.newContext({ viewport: { width: w, height: h } }); const m = await context.newPage();
    await m.setContent(readFileSync("e2e/_mock.html", "utf8"), { waitUntil: "networkidle" }); await m.evaluate(() => document.fonts.ready); await m.waitForTimeout(500);
    await m.screenshot({ path: `${OUT}/mock-${w}-light.png` }); entry.mock = await m.evaluate(measure); await context.close();
    out[w] = entry; writeFileSync(`${OUT}/measure.json`, JSON.stringify(out));
  }
});
