// TEMPORARY: pictures of settings, people, sign-in and public pages. Removed before merge.
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";

test.describe.configure({ retries: 0 });
test.setTimeout(1_500_000);
const OUT = "test-results-shots/b9b-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const log: Record<string, unknown> = {};
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000);

async function shoot(page: Page, name: string, url: string, prepare?: () => Promise<unknown>) {
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(url);
    await page.locator("h1").first().waitFor({ timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
    await prepare?.();
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.waitForTimeout(150);
        await motionSettled(page);
        // The app scrolls inside itself, so the window is made as tall as the page.
        const tall = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll("main, [data-scroll], .overflow-y-auto")].filter((e) => e.clientWidth > innerWidth / 3).map((e) => e.scrollHeight + e.getBoundingClientRect().top)));
        if (tall > h) await page.setViewportSize({ width: w, height: Math.min(Math.ceil(tall), 3200) });
        await page.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png` });
        if (tall > h) await page.setViewportSize({ width: w, height: h });
      }
      const wide = await page.evaluate(() => {
        const out = [...document.querySelectorAll("main *")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 1 && b.right > innerWidth + 1 && !e.closest(".overflow-x-auto, .overflow-auto, .overflow-hidden"); }).slice(0, 3).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`);
        const small = [...document.querySelectorAll("main *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) && e.getBoundingClientRect().width > 1 && parseFloat(getComputedStyle(e).fontSize) < 13).slice(0, 4).map((e) => `${getComputedStyle(e).fontSize} ${e.textContent?.slice(0, 30)}`);
        // A word, up to its hyphens and dots, whose letters sit on more than one line.
        const broken = [...document.querySelectorAll("table *, [role=table] *, main li *")].flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3).flatMap((n) => [...(n.textContent ?? "").matchAll(/[A-Za-z0-9]+/g)].filter((m) => { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); return r.getClientRects().length > 1; }).map((m) => m[0]))).slice(0, 8);
        return { broken, sideways: document.documentElement.scrollWidth - innerWidth, out, small };
      });
      if (wide.sideways > 0 || wide.out.length || wide.small.length || wide.broken.length) log[`${name}-${w}`] = wide;
    }
  } catch (error) { log[`${name}-error`] = String(error).slice(0, 400); }
  writeFileSync(`${OUT}/log-${test.info().title.replaceAll(" ", "-")}.json`, JSON.stringify(log, null, 1));
}

async function team(browser: Parameters<typeof signUp>[0]) {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), sam = await signUp(browser, "Sam"), lee = await signUp(browser, "Lee"), gus = await signUp(browser, "Gus");
  const prisma = await db();
  for (const [who, name] of [[maya, "Maya Okafor"], [sam, "Sam Adeyemi"], [lee, "Lee Chen"], [gus, "Gus Lindqvist-Andersson"]] as const) await prisma.user.update({ where: { id: who.id }, data: { name } });
  const ws = await sharedWorkspace(maya, sam, lee);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform" } });
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: ws.id, userId: sam.id } }, data: { role: "ADMIN" } });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: gus.id, role: "GUEST", guestExpiresAt: ahead(6) } as never });
  return { maya, sam, lee, gus, ws, prisma };
}

test("personal and public", async ({ browser, page }) => {
  const { maya, ws, prisma } = await team(browser);
  await page.goto("/login");
  log["login-preloads"] = await page.evaluate(() => [...document.querySelectorAll("link[rel=preload][as=font]")].map((e) => e.getAttribute("href")));
  log["login-fonts"] = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => /woff2?/.test(e.name)).map((e) => e.name.split("/").at(-1)));
  const token = randomBytes(32).toString("base64url");
  await prisma.workspaceInvite.create({ data: { workspaceId: ws.id, createdById: maya.id, tokenHash: createHash("sha256").update(token).digest("hex"), role: "MEMBER", name: "Design team", expiresAt: ahead(7) } });
  await prisma.apiToken.create({ data: { id: `p${randomUUID().slice(0, 11)}`, kind: "PERSONAL", name: "Release notes script", userId: maya.id, allWorkspaces: true, scopes: ["read", "decisions:write"], secretHash: randomUUID(), lastFour: "x7Qk", expiresAt: ahead(30), createdById: maya.id, createdByLabel: "Maya Okafor" } });
  for (const [name, url] of [["login", "/login"], ["login-message", "/login?error=cancelled&provider=google"], ["register", "/register"], ["join-bad", "/join/not-a-real-token"], ["unsubscribe", "/unsubscribe/not-a-real-token"], ["developers", "/developers"], ["offline", "/offline"], ["landing", "/"]] as const) await shoot(page, name, url);
  for (const [name, url] of [["join", `/join/${token}`], ["settings", "/settings"], ["account", "/settings/account"], ["profile", "/settings/account/profile"], ["email-change", "/settings/account/email"], ["password", "/settings/account/password"], ["your-data", "/settings/account/data"], ["security", "/settings/security"], ["sessions", "/settings/security/sessions"], ["two-step", "/settings/security/two-step"], ["security-log", "/settings/security/log"], ["notifications", "/settings/notifications"], ["kinds", "/settings/notifications/kinds"], ["digest", "/settings/notifications/digest"], ["notify-workspaces", "/settings/notifications/workspaces"], ["devices", "/settings/notifications/devices"], ["your-workspaces", "/settings/workspaces"], ["appearance", "/settings/appearance"], ["api-tokens", "/settings/api-tokens"]] as const) await shoot(maya.page, name, url);
  await shoot(maya.page, "two-step-set-up", "/settings/security/two-step", async () => { await maya.page.getByRole("button", { name: "Set up two-step sign-in" }).click(); await maya.page.getByLabel("Setup key").waitFor(); });
});
