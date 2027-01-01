// TEMPORARY: pictures and measures of the discussions pages. Removed before merge.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";
test.describe.configure({ retries: 0 });
test.setTimeout(900_000);
const OUT = "test-results-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const axeSource = "node_modules/axe-core/axe.min.js";
const measure = () => {
  const r = (n: number) => Math.round(n * 10) / 10;
  const mock = Boolean(document.querySelector("#top"));
  const q = (s: string, root: ParentNode | null | undefined = document) => root?.querySelector(s) ?? null;
  const main = q("main")!;
  const articles = [...main.querySelectorAll("article")];
  const card = mock ? [...main.querySelectorAll("div")].find((e) => (e as HTMLElement).style.background.includes("159, 211, 180")) ?? null : q("section.bg-mint", main);
  const body = (a?: Element) => mock ? q("p", a) : q(".md", a) ;
  const head = (a?: Element) => a ? [...a.querySelectorAll("span")].find((e) => getComputedStyle(e).fontWeight === "600") ?? null : null;
  const area = mock ? q("#reply") : q("#comment-body-root");
  const box = mock ? area?.parentElement : area?.closest(".canopy-field-frame");
  const side = q("aside", main);
  const secs = side ? [...side.querySelectorAll("section")] : [];
  const row = (i: number) => mock ? q("div", secs[i]) : q("li", secs[i]);
  const picks: Record<string, Element | null | undefined> = {
    main, h1: q("h1", main), meta: q("h1", main)?.nextElementSibling, first: articles[0], name: head(articles[0]), date: mock ? head(articles[0])?.nextElementSibling : q("time", articles[0]), body: body(articles[0]),
    second: articles[1], secondBody: body(articles[1]), third: articles[2], card, cardLead: q("p", card), cardTitle: q("h2, h3", card), cardText: card?.querySelectorAll("p")[1], cardButton: q("button, a", card),
    box, label: q("label", box), area, attach: box ? [...box.querySelectorAll("button")].find((e) => /Attach/.test(e.textContent ?? "")) : null, send: box ? [...box.querySelectorAll("button")].at(-1) : null,
    side, sideHead: q("h2", secs[0]), decision: row(0), decisionLink: q("a", secs[0]), people: secs[1], person: row(1), files: secs[2], file: row(2),
  };
  return Object.fromEntries(Object.entries(picks).map(([k, e]) => { if (!e) return [k, null]; const b = e.getBoundingClientRect(), c = getComputedStyle(e);
    return [k, { x: r(b.x), y: r(b.y + scrollY), w: r(b.width), h: r(b.height), font: `${c.fontSize}/${c.lineHeight} ${c.fontWeight} ${c.fontFamily.split(",")[0]} ${c.letterSpacing}`, color: c.color, bg: c.backgroundColor, pad: c.padding }]; }));
};
const audit = async (page: Page) => { await page.addScriptTag({ path: axeSource }); await motionSettled(page); return page.evaluate(async () => (await (window as never as { axe: { run: (d: Document, o: object) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[]; failureSummary: string }> }> }> } }).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.failureSummary}`).join(" | ")}`)); };
const small = () => [...document.querySelectorAll("main *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && e.getBoundingClientRect().width > 2).flatMap((e) => { const c = getComputedStyle(e); return parseFloat(c.fontSize) < 13 || c.textTransform === "uppercase" || /Courier/.test(c.fontFamily.split(",")[0]!) ? [`${c.fontSize} ${c.textTransform} ${c.fontFamily.slice(0, 20)} ${e.textContent!.trim().slice(0, 40)}`] : []; });
const round = () => [...document.querySelectorAll("main *")].filter((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 2 && e.getBoundingClientRect().width > 2).map((e) => `${getComputedStyle(e).borderTopLeftRadius} ${e.tagName} ${String(e.getAttribute("class")).slice(0, 60)}`);
const split = () => [...document.querySelectorAll("#decision-proposal label span, main button, main h1, main h2, main h3, main li, main label")].flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3).flatMap((n) => [...n.textContent!.matchAll(/\p{L}[\p{L}'’-]*/gu)].flatMap((m) => { const g = document.createRange(); g.setStart(n, m.index!); g.setEnd(n, m.index! + m[0].length); return new Set([...g.getClientRects()].map((b) => Math.round(b.top))).size > 1 ? [m[0]] : []; })));
test("discussion shots", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), ada = await signUp(browser, "Ada"), sam = await signUp(browser, "Sam"), lee = await signUp(browser, "Lee"), gus = await signUp(browser, "Gus");
  const prisma = await db();
  for (const [m, name] of [[maya, "Maya Okafor"], [ada, "Ada Bello"], [sam, "Sam Adeyemi"], [lee, "Lee Chen"], [gus, "Gus Lind"]] as const) await prisma.user.update({ where: { id: m.id }, data: { name } });
  const ws = await sharedWorkspace(maya, ada, sam, lee); await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform" } });
  const on = (d: string) => new Date(`2026-${d}T10:00:00Z`);
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "Where do sessions go after Redis?", body: "Our license reason broke overnight, so this is open again. We run 7.2, so nothing is urgent. I’d like us to agree before the next upgrade.", createdAt: on("03-20") } });
  const reply = (authorId: string, d: string, body: string, more: object = {}) => prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId, body, createdAt: on(d), ...more } });
  const second = await reply(ada.id, "03-29", "Valkey was announced yesterday under the Linux Foundation. It carries on from Redis 7.2.4 and keeps the BSD license. No single company owns it, which was my worry in February.");
  const third = await reply(sam.id, "04-02", "I read through the move. Our client library stays as it is, and we would only change where it points.");
  for (const userId of [maya.id, lee.id]) await prisma.reaction.create({ data: { workspaceId: ws.id, commentId: second.id, userId, emoji: "👍" } });
  const decision = (question: string, more: object) => prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: sam.id, createdByLabel: "Sam Adeyemi", question, outcome: "Yes.", rationale: "It fits.", idempotencyKey: randomUUID(), ...more } as never });
  await decision("Sessions live in Redis", { status: "DECIDED", decidedAt: on("04-03"), createdAt: on("04-03") });
  await decision("Move sessions to Valkey", { createdAt: on("04-02"), sourceCommentId: third.id });
  await prisma.attachment.create({ data: { workspaceId: ws.id, uploaderId: maya.id, key: randomUUID(), fileName: "session-move.md", contentType: "text/markdown", size: 4300, status: "ATTACHED", attachedAt: new Date(), discussionId: discussion.id } as never }).catch((e: Error) => console.log("file", e.message.slice(-300)));
  // A second one with everything that is not in the mock-up.
  const busy = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "What should happen when a background job fails more than three times in a row?", body: "Three things to settle:\n\n- who hears about it\n- how long we keep it\n- what `retry` means", createdAt: on("05-02"), editCount: 1 } });
  await prisma.discussionRevision.create({ data: { discussionId: busy.id, workspaceId: ws.id, version: 1, title: "What happens when a job fails?", body: "Two things to settle.", fileNames: [], editedById: maya.id, editorLabel: "Maya Okafor" } as never }).catch((e: Error) => console.log("revision", e.message.slice(-300)));
  const asked = await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: busy.id, authorId: sam.id, body: "Who owns the dead-letter queue?", createdAt: on("05-03"), pinnedAt: new Date(), pinnedById: maya.id } });
  await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: busy.id, authorId: ada.id, parentCommentId: asked.id, depth: 1, body: "Platform does, since March.", createdAt: on("05-04") } });
  await prisma.commentQuestion.create({ data: { workspaceId: ws.id, discussionId: busy.id, commentId: asked.id, askerId: sam.id } as never }).catch((e: Error) => console.log("question", e.message.slice(-300)));
  await prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: busy.id, sourceDiscussionTitle: busy.title, createdById: maya.id, createdByLabel: "Maya Okafor", question: "Alert after the third failure", idempotencyKey: randomUUID() } });
  const fresh = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: ada.id, title: "Release checklist", body: "What must be true?" } });
  const empty = await sharedWorkspace(maya);
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: gus.id, role: "GUEST" } as never });
  const shared = await prisma.decision.findFirst({ where: { workspaceId: ws.id, question: "Move sessions to Valkey" } });
  await prisma.guestGrant.create({ data: { workspaceId: ws.id, userId: gus.id, access: "PARTICIPATE", grantedById: maya.id, kind: "DECISION", decisionId: shared!.id } as never }).catch((e: Error) => console.log("grant", e.message.slice(-300)));
  await prisma.discussionFollow.create({ data: { workspaceId: ws.id, discussionId: discussion.id, userId: maya.id, state: "FOLLOWING" } as never }).catch((e: Error) => console.log("follow", e.message.slice(-200)));
  const base = `/workspace/${ws.id}`, out: Record<string, Record<string, unknown>> = {};
  const both = async (p: Page, name: string, w: number, fullPage = true) => {
    const entry = (out[w] ??= {});
    for (const colorScheme of ["light", "dark"] as const) { await p.emulateMedia({ colorScheme, reducedMotion: "reduce" }); await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png`, fullPage }); entry[`${name}-axe-${colorScheme}`] = await audit(p); }
    entry[`${name}-facts`] = { sideways: await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), small: await p.evaluate(small), round: await p.evaluate(round), split: await p.evaluate(split) };
    await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  };
  for (const [w, h] of SIZES) {
    const open = async (url: string, who = maya) => { const p = await who.context.newPage(); await p.setViewportSize({ width: w, height: h }); await p.emulateMedia({ reducedMotion: "reduce" }); await p.goto(url); await p.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => console.log("no heading", url)); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1500); return p; };
    let p = await open(`${base}/discussions/${discussion.id}`);
    (out[w] ??= {}).app = await p.evaluate(measure);
    await both(p, "discussion", w); await p.evaluate(() => scrollTo(0, 0)); await both(p, "discussion-screen", w, false);
    await p.getByRole("button", { name: "Following" }).filter({ visible: true }).click().catch(() => console.log("no follow menu")); await both(p, "follow", w, false); await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "Propose decision" }).click(); await p.waitForTimeout(500); await both(p, "propose", w); await p.close();
    p = await open(`${base}/discussions/${busy.id}`);
    await p.getByRole("button", { name: "Check for replies" }).first().click(); await p.waitForTimeout(600); await p.getByRole("button", { name: "Reply", exact: true }).first().click(); await p.waitForTimeout(400); await both(p, "busy", w);
    await p.getByRole("button", { name: /show edit history/ }).first().click().catch(() => console.log("no history")); await p.waitForTimeout(600); await both(p, "history", w, false); await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "Discussion actions" }).click(); await p.getByRole("menuitem", { name: "Edit discussion" }).click(); await p.waitForTimeout(400); await both(p, "edit", w); await p.close();
    p = await open(`${base}/discussions/${fresh.id}`); await both(p, "fresh", w); await p.close();
    p = await open(`${base}/discussions`); await both(p, "list", w); await p.getByRole("button", { name: "New discussion" }).click(); await p.waitForTimeout(400); await both(p, "create", w); await p.close();
    p = await open(`/workspace/${empty.id}/discussions`); await both(p, "empty", w); await p.close();
    for (const [name, url] of [["guest-list", `${base}/discussions`], ["guest-discussion", `${base}/discussions/${discussion.id}`], ["guest-shared", `${base}/shared`]] as const) { p = await open(url, gus); await both(p, name, w); (out[w]![`${name}-facts`] as Record<string, unknown>).url = p.url().replace(/^https?:..[^/]+/, ""); await p.close(); }
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width: w, height: h } }); const m = await context.newPage();
      await m.setContent(readFileSync("e2e/_mock.html", "utf8").replace("ap THEME", theme === "dark" ? "ap dk" : "ap"), { waitUntil: "networkidle" }); await m.evaluate(() => document.fonts.ready); await m.waitForTimeout(400);
      await m.screenshot({ path: `${OUT}/mock-${w}-${theme}.png`, fullPage: true }); out[w]![`mock-${theme}`] = await m.evaluate(measure); await context.close();
    }
    const d = await open(`${base}/discussions/${discussion.id}`); await d.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" }); await d.waitForTimeout(300); out[w]!["app-dark"] = await d.evaluate(measure); await d.close();
    writeFileSync(`${OUT}/measure.json`, JSON.stringify(out));
  }
});
