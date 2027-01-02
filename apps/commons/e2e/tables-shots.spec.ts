// TEMPORARY: pictures of the lists as tables. Removed before merge.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { test, type Page } from "@playwright/test";
import { signInCurator, turnOnTwoStep } from "./helpers/curator";
import { db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";
import { emptyRegister, expireRegister, seedRegister } from "./helpers/register";
test.describe.configure({ retries: 0 });
test.setTimeout(1_500_000);
const OUT = "test-results-shots/tables-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const LONG = "Turn off the session table in the database once every service has moved and nobody has signed in through the old path for thirty days";
test("table shots", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const notes: string[] = [];
  const maya = await signUp(browser, "Maya"), sam = await signUp(browser, "Sam"), gus = await signUp(browser, "Gus");
  const prisma = await db();
  for (const [member, name] of [[maya, "Maya Okafor"], [sam, "Oluwaseun Bartholomew Adeyemi-Richardson"]] as const) { await prisma.user.update({ where: { id: member.id }, data: { name } }); member.name = name; }
  const ws = await sharedWorkspace(maya, sam);
  const day = 86_400_000, at = (days: number) => new Date(Date.now() + days * day);
  const dayAt = (days: number) => new Date(`${at(days).toISOString().slice(0, 10)}T00:00:00.000Z`);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform engineering and reliability" } });
  const by = { workspaceId: ws.id, createdById: maya.id, createdByLabel: maya.name };
  const safe = <T,>(what: string, run: Promise<T>) => run.catch((error: Error) => { notes.push(`seed ${what}: ${error.message.slice(-250)}`); return null; });
  const talks: { id: string; title: string }[] = [];
  for (const title of ["Where should web sessions live?", LONG, "Do we still need a nightly restart window?"]) talks.push(await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: talks.length ? sam.id : maya.id, title, body: "Say what you would keep and what you would drop." } }));
  const reply = await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: talks[1]!.id, authorId: sam.id, body: "Redis, because we already run it, the restart is under two seconds and nobody has to learn anything new to look after it." } });
  const decide = (question: string, status: string, ago: number, over: object = {}) => prisma.decision.create({ data: { ...by, sourceWorkspaceId: ws.id, sourceDiscussionId: talks[0]!.id, sourceDiscussionTitle: talks[0]!.title, ownerId: maya.id, question, outcome: "Redis.", rationale: "Reads happen on every request.", status, decidedAt: status === "PROPOSED" ? null : at(-ago), createdAt: at(-ago - 2), idempotencyKey: randomUUID(), ...over } as never });
  const redis = await decide("Web sessions live in Redis", "DECIDED", 6, { confidence: "HIGH", revisitAt: dayAt(-1) });
  const restart = await decide(`${LONG}, and keep the runbook`, "DECIDED", 40, { ownerId: sam.id });
  const queue = await decide("Every new service gets its own queue, its own alerts and its own name on the on-call page", "PROPOSED", 3, { ownerId: null });
  await decide("Sessions live in signed cookies", "SUPERSEDED", 60, { supersededAt: at(-6) });
  for (const [from, to, type] of [[redis.id, restart.id, "RELATES_TO"], [queue.id, redis.id, "DEPENDS_ON"]]) await safe("link", prisma.decisionLink.create({ data: { workspaceId: ws.id, fromId: from, toId: to, type, createdById: maya.id, createdByLabel: maya.name } as never }));
  const page = (title: string, position: string, over: object = {}) => prisma.page.create({ data: { ...by, position, title, ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: sam.id, lastEditedLabel: sam.name, ...over } as never });
  const kit = await page("Runbooks", "a0", { icon: "📘" });
  const doc = await page(`Restart Redis: ${LONG}`, "a1", { parentId: kit.id });
  await page("On-call guide", "a2", { access: "PRIVATE" });
  await page("Old deploy notes", "a5", { archivedAt: at(-2), archivedById: maya.id });
  await page(LONG, "a6", { archivedAt: at(-9), archivedById: sam.id });
  await page(`Incident review, ${LONG}`, "a7", { isTemplate: true, templateDescription: "After an outage: what happened, what we changed, and what we will look at again in thirty days" });
  await prisma.decision.update({ where: { id: restart.id }, data: { sourceWorkspaceId: null, sourceDiscussionId: null, sourcePageId: doc.id } });
  for (const data of [{ decisionId: restart.id }, { discussionId: talks[1]!.id }, { commentId: reply.id }, { pageId: doc.id }]) await safe("saved", prisma.savedItem.create({ data: { userId: maya.id, workspaceId: ws.id, ...data } }));
  const channel = (name: string, over: object = {}) => prisma.conversation.create({ data: { ...by, kind: "PUBLIC_CHANNEL", name, memberCount: 2, ...over } });
  const design = await channel("design", { description: "Crits on Fridays" });
  const long = await channel("platform-engineering-and-reliability-announcements-for-everyone-in-the-company", { description: LONG, memberCount: 0 });
  await channel("old-launch-room", { archivedAt: at(-9) });
  await prisma.conversationMember.createMany({ data: [maya, sam].map((member) => ({ conversationId: design.id, workspaceId: ws.id, userId: member.id })) });
  const later = (body: string, over: object) => prisma.scheduledMessage.create({ data: { workspaceId: ws.id, authorId: maya.id, conversationId: design.id, body, sendAt: at(1), timeZone: "UTC", ...over } });
  await later("Reminder: demo at 3.", {}); await later(`${LONG}.\n\nSay so here if it is not true for your service.`, { conversationId: null, discussionId: talks[1]!.id });
  await later(`Ship it. ${LONG}`, { status: "FAILED", failureReason: "ARCHIVED", sendAt: at(-1) });
  const remind = (over: object) => prisma.reminder.create({ data: { workspaceId: ws.id, userId: maya.id, remindAt: at(1), ...over } });
  await remind({ decisionId: redis.id }); await remind({ discussionId: talks[1]!.id, note: LONG }); await remind({ note: `Renew the domain. ${LONG}`, status: "FIRED", firedAt: at(-0.1), remindAt: at(-0.1), snoozeCount: 2 });
  for (const [i, [text, due, checked]] of ([[LONG, -2, false], ["Update the on-call guide", 0, false], ["Write the plan", 6, true]] as const).entries()) await safe("task", prisma.pageTask.create({ data: { workspaceId: ws.id, pageId: doc.id, blockId: `t${i}`, text, assigneeId: maya.id, dueOn: dayAt(due), checked, checkedAt: checked ? at(-1) : null } }));
  const grant = { workspaceId: ws.id, userId: gus.id, grantedById: maya.id };
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: gus.id, role: "GUEST", guestExpiresAt: at(30), guestInvitedById: maya.id } as never });
  await prisma.guestGrant.create({ data: { ...grant, kind: "CHANNEL", conversationId: long.id, access: "PARTICIPATE" } });
  await prisma.conversationMember.create({ data: { workspaceId: ws.id, conversationId: long.id, userId: gus.id } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "PAGE", pageId: doc.id, access: "COMMENT" } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "DECISION", decisionId: restart.id, access: "PARTICIPATE" } });
  await prisma.premise.deleteMany({});
  await seedRegister({ published: [9, 31, 47, 55, 60, 70, 71, 85], drafts: [18, 62, 69] });
  const [curator] = await signInCurator(browser); await turnOnTwoStep(); await expireRegister(curator.page);
  const fact = await prisma.premise.findFirstOrThrow({ where: { number: 31 } });
  await safe("finding", prisma.premiseFinding.create({ data: { premiseId: fact.id, before: { endsOn: "2028-04-30" }, observed: { endsOn: "2026-12-01" } } as never }));
  await maya.page.waitForTimeout(65_000);

  const base = `/workspace/${ws.id}`;
  const menu = (row = 0) => (page: Page) => page.getByRole("main").getByRole("button", { name: /^Actions for / }).nth(row).click();
  const choose = (action: string | RegExp, row = 0) => async (page: Page) => { await menu(row)(page); await page.getByRole("menuitem", { name: action }).first().click(); await page.getByRole("dialog").waitFor({ timeout: 5_000 }); };
  const shots: [Page, string, string, ((page: Page) => Promise<unknown>)?][] = [
    [maya.page, "pages", `${base}/pages`], [maya.page, "pages-menu", `${base}/pages`, menu()], [maya.page, "pages-rename", `${base}/pages`, choose("Rename")],
    [maya.page, "trash", `${base}/pages?filter=trash`], [maya.page, "templates", `${base}/pages/templates`], [maya.page, "template-use", `${base}/pages/templates`, choose(/^Use/)],
    [maya.page, "decisions", `${base}/decisions`], [maya.page, "decisions-menu", `${base}/decisions`, menu(1)], [maya.page, "decisions-details", `${base}/decisions`, choose("View details", 1)],
    [maya.page, "record", `${base}/decisions/${restart.id}`], [maya.page, "timeline", `${base}/decisions/timeline`], [maya.page, "health", `${base}/decisions/health`],
    [maya.page, "graph-list", `${base}/decisions/graph`, (page) => page.getByRole("tab", { name: "List" }).click()],
    [maya.page, "discussions", `${base}/discussions`], [maya.page, "discussions-menu", `${base}/discussions`, menu(1)], [maya.page, "discussions-delete", `${base}/discussions`, choose("Delete discussion", 1)],
    [maya.page, "overview", base], [maya.page, "saved", "/saved"], [maya.page, "saved-menu", "/saved", menu()],
    [maya.page, "scheduled", "/scheduled"], [maya.page, "scheduled-send", "/scheduled", choose("Send now", 1)], [maya.page, "reminders", "/scheduled/reminders"], [maya.page, "reminders-snooze", "/scheduled/reminders", choose("Snooze")],
    [maya.page, "action-items", "/action-items"], [maya.page, "action-items-done", "/action-items", choose("Mark done")],
    [maya.page, "channels", `${base}/channels`], [maya.page, "channels-menu", `${base}/channels`, menu()], [maya.page, "channels-edit", `${base}/channels`, choose("Edit channel")], [maya.page, "channels-details", `${base}/channels`, choose("View details")],
    [maya.page, "channel-people", `${base}/c/${design.id}`, (page) => page.getByRole("button", { name: /Show people$/ }).click()],
    [gus.page, "shared", `${base}/shared`], [gus.page, "shared-menu", `${base}/shared`, menu()],
    [curator.page, "curate", "/premises/curate"], [curator.page, "curate-menu", "/premises/curate", menu(5)], [curator.page, "curate-read", "/premises/curate", (page) => page.locator("[id^=draft-]").first().click()],
    [maya.page, "register", "/premises"],
  ];
  for (const [w, height] of SIZES) {
    for (const [page, name, url, act] of shots.filter(([, name]) => /^(decisions|timeline|discussions|overview|record)$/.test(name))) {
      await page.setViewportSize({ width: w, height });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto(url).catch((error: Error) => notes.push(`${name}-${w} goto ${error.message.slice(0, 120)}`));
      await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => notes.push(`${name}-${w} no h1`));
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
      await page.getByText(/^Loading/).first().waitFor({ state: "hidden", timeout: 8_000 }).catch(() => notes.push(`${name}-${w} still loading`));
      if (act) await act(page).then(() => page.waitForTimeout(500)).catch((error: Error) => notes.push(`${name}-${w} act ${error.message.slice(0, 200)}`));
      await page.evaluate(() => document.fonts.ready);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.waitForTimeout(200); await motionSettled(page);
        await page.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png`, fullPage: !act });
      }
      const found = await page.evaluate(() => {
        const shown = (e: Element) => e.getBoundingClientRect().width > 2 && e.getBoundingClientRect().height > 2;
        const tall = [...document.querySelectorAll("tbody tr")].filter((e) => e.getBoundingClientRect().height > 64).map((e) => `${Math.round(e.getBoundingClientRect().height)}:${e.textContent?.slice(0, 30)}`).slice(0, 4);
        const narrow = [...document.querySelectorAll("tbody th")].filter(shown).map((e) => Math.round(e.getBoundingClientRect().width));
        // Cut off, with no ellipsis anywhere around it.
        const cut = [...document.querySelectorAll("tbody td *, tbody th *, thead th")].filter((e) => {
          if (!shown(e) || e.closest(".sr-only") || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())) return false;
          const range = document.createRange(); range.selectNodeContents(e); const right = range.getBoundingClientRect().right;
          const cell = e.closest("td, th")!; let dots = false;
          for (let up: Element | null = e; up && up !== cell.parentElement; up = up.parentElement) if (getComputedStyle(up).textOverflow === "ellipsis") dots = true;
          return right > cell.getBoundingClientRect().right + 1 && !dots;
        }).map((e) => e.textContent?.slice(0, 30)).slice(0, 4);
        const heads = [...document.querySelectorAll("thead th")].filter((e) => shown(e) && !e.closest(".sr-only") && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent).slice(0, 4);
        return { over: document.documentElement.scrollWidth - innerWidth, tall, cut, heads, first: narrow.length ? Math.min(...narrow) : null };
      });
      if (found.over > 0 || found.tall.length || found.cut.length || found.heads.length || (found.first !== null && found.first < 180)) notes.push(`${name}-${w} ${JSON.stringify(found)}`);
      writeFileSync(`${OUT}/notes.txt`, notes.join("\n"));
    }
  }
  await emptyRegister(browser);
});
