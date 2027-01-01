// TEMPORARY: pictures of the sweep's part C. Removed before merge.
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "./helpers/live";
import { motionSettled } from "./helpers/motion";

test.describe.configure({ retries: 0 });
test.setTimeout(840_000);
const OUT = "test-results-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;

const facts = () => {
  const shown = (e: Element) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2; };
  const all = [...document.querySelectorAll("main *, [role=dialog] *, [data-scope=popover] *")].filter(shown);
  const name = (e: Element) => `${e.tagName} ${String(e.getAttribute("class")).slice(0, 50)} "${(e.textContent ?? "").trim().slice(0, 30)}"`;
  const text = (e: Element) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    outside: all.filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest("[aria-hidden=true]")).slice(0, 5).map(name),
    small: all.filter((e) => text(e) && parseFloat(getComputedStyle(e).fontSize) < 13).slice(0, 6).map(name),
    caps: all.filter((e) => text(e) && (getComputedStyle(e).textTransform === "uppercase" || (/Courier/.test(getComputedStyle(e).fontFamily.split(",")[0]!) && !e.closest("code, pre, kbd")))).slice(0, 6).map(name),
    round: all.filter((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 2).slice(0, 12).map(name),
    cut: all.filter((e) => text(e) && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && !["INPUT", "TEXTAREA"].includes(e.tagName)).slice(0, 8).map(name),
  };
};
const audit = async (page: Page) => {
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  return page.evaluate(async () => (await (window as never as { axe: { run: (d: Document, o: object) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[]; failureSummary: string }> }> }> } }).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.failureSummary}`).join(" | ")}`));
};

test("pictures of messages, Inbox, Search, Ask and Catch me up", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), ada = await signUp(browser, "Ada"), sam = await signUp(browser, "Sam"), lee = await signUp(browser, "Lee");
  const prisma = await db();
  const try_ = async <T>(what: string, run: () => Promise<T>) => run().catch((e: Error) => { console.log("SEED", what, e.message.slice(-400)); return null; });
  for (const [m, name] of [[maya, "Maya Okafor"], [ada, "Ada Bello"], [sam, "Sam Adeyemi"], [lee, "Lee Chen"]] as const) { m.name = name; await prisma.user.update({ where: { id: m.id }, data: { name } }); }
  const ws = await sharedWorkspace(maya, ada, sam, lee);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform", aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: maya.id, aiChangedAt: new Date() } });
  const started = Date.now();
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const talk = async (data: object, people: Array<typeof maya>) => {
    const made = await prisma.conversation.create({ data: { workspaceId: ws.id, createdById: maya.id, createdByLabel: "Maya Okafor", memberCount: people.length, lastMessageAt: new Date(), ...data } as never });
    await prisma.conversationMember.createMany({ data: people.map((p) => ({ conversationId: made.id, workspaceId: ws.id, userId: p.id, ...(p === maya ? { lastReadAt: ago(1) } : {}) })) as never });
    return made;
  };
  const everyone = [maya, ada, sam, lee];
  const incidents = await talk({ kind: "PUBLIC_CHANNEL", name: "incidents", topic: "What broke, who is on it, and what we learned. Keep the timeline here so the write-up is easy." }, everyone);
  await talk({ kind: "PUBLIC_CHANNEL", name: "releases", description: "Every release, with its notes and who to ask about it." }, [maya, sam]);
  await talk({ kind: "PUBLIC_CHANNEL", name: "data-platform-migration-planning", description: "Moving the warehouse before the contract ends in June." }, [ada, lee]);
  const quiet = await talk({ kind: "PRIVATE_CHANNEL", name: "hiring-platform-engineers" }, [maya, ada]);
  const direct = await talk({ kind: "DIRECT", dmKey: [maya.id, sam.id].sort().join(",") }, [maya, sam]);
  const group = await talk({ kind: "GROUP", dmKey: [maya.id, sam.id, ada.id, lee.id].sort().join(",") }, everyone);
  const say = (conversationId: string, who: typeof maya, hours: number, body: string, more: object = {}) => prisma.message.create({ data: { workspaceId: ws.id, conversationId, authorId: who.id, authorLabel: who.name, body, createdAt: ago(hours), ...more } as never });
  await say(incidents.id, ada, 49, "Ada joined.", { kind: "SYSTEM", metadata: { action: "joined" } });
  const first = await say(incidents.id, sam, 48, "Sessions are dropping for about 2% of sign-ins since 09:40. I am looking at the Redis failover.");
  await say(incidents.id, sam, 47.98, "Graphs: p99 went from 4 ms to 310 ms, then back.");
  await say(incidents.id, ada, 47.5, "Two things to check:\n\n- was `maxmemory-policy` changed in the last deploy?\n- did the replica catch up before it was promoted?\n\n```sh\nredis-cli info replication | grep lag\n```");
  await say(incidents.id, maya, 47, "I will tell support. Please write the cause here when you have it.", { editCount: 1, editedAt: ago(46.9) });
  const reply = await say(incidents.id, lee, 25, "The replica was 40 seconds behind, so people who signed in during that time were signed out. We should decide whether sessions stay in Redis.", { replyToId: first.id });
  for (const [who, emoji] of [[maya, "👍"], [sam, "👍"], [ada, "👀"]] as const) await try_("reaction", () => prisma.reaction.create({ data: { workspaceId: ws.id, messageId: reply.id, userId: who.id, emoji } as never }));
  const line = await say(incidents.id, sam, 3, "When shall we run the failover test again?", { kind: "POLL" });
  await try_("poll", () => prisma.poll.create({ data: { workspaceId: ws.id, conversationId: incidents.id, messageId: line.id, question: "When shall we run the failover test again?", createdById: sam.id, createdByLabel: sam.name, options: { create: [{ position: 0, label: "Thursday morning" }, { position: 1, label: "Next week, after the release" }] } } as never }));
  await say(incidents.id, ada, 0.4, "@maya the write-up is ready for you to read.");
  await say(incidents.id, lee, 0.3, "I added the graphs to it.");
  await say(quiet.id, ada, 2, "Two people to meet this week. Notes are in the page.");
  await say(direct.id, sam, 26, "Can you read the session move before lunch?");
  await say(direct.id, maya, 25, "Yes. I have one question about the client library: does it need a new version, or only a new address?");
  await say(direct.id, sam, 0.2, "Only the address. I will add that to the proposal.");
  await say(group.id, lee, 5, "Shall the four of us meet on Thursday?");
  const decide = (question: string, more: object) => prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionTitle: "Sessions", createdById: sam.id, createdByLabel: sam.name, question, outcome: "Yes.", rationale: "Session reads happen on every request, so they have to be quick.", ownerId: maya.id, idempotencyKey: randomUUID(), ...more } as never });
  const redis = await decide("Sessions live in Redis", { status: "DECIDED", decidedAt: ago(30), number: 1 });
  await decide("Move sessions to Valkey", { createdAt: ago(20) });
  for (const title of ["Where do sessions go after Redis?", "Release checklist for the session move"]) {
    const d = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: ada.id, title, body: "Our license reason broke overnight, so sessions are open again. We run 7.2, so nothing is urgent.", createdAt: ago(18) } });
    await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: d.id, authorId: sam.id, body: "I read through the move. Our client library keeps its sessions as they are.", createdAt: ago(9) } });
  }
  const notify = (type: string, who: typeof maya, message: string, more: object) => try_(type, () => prisma.notification.create({ data: { recipientUserId: maya.id, actorUserId: who.id, workspaceId: ws.id, type, message, dedupeKey: randomUUID(), ...more } as never }));
  await notify("MENTION", ada, "Ada Bello mentioned you in #incidents: the write-up is ready for you to read.", { conversationId: incidents.id });
  await notify("DISSENT_ADDED", sam, "Sam Adeyemi disagreed with Sessions live in Redis", { metadata: { decisionId: redis.id } });
  await notify("DIRECT_MESSAGE", sam, "Only the address. I will add that to the proposal.", { conversationId: direct.id });
  await notify("DECISION_DELIVERED", maya, "All the work for Sessions live in Redis is done.", { metadata: { decisionId: redis.id }, readAt: new Date() });
  for (const [body, status, hours] of [["Reminder: the failover test is on Thursday at 10:00. Please keep the deploy window free.", "PENDING", 20], ["Release notes are out.", "PENDING", 70], ["Can someone look at the alert?", "FAILED", -5]] as const)
    await try_("scheduled", () => prisma.scheduledMessage.create({ data: { workspaceId: ws.id, authorId: maya.id, conversationId: incidents.id, body, sendAt: ago(-hours), timeZone: "UTC", status, ...(status === "FAILED" ? { failureReason: "ARCHIVED" } : {}) } as never }));
  await try_("due", () => prisma.reminder.create({ data: { workspaceId: ws.id, userId: maya.id, messageId: first.id, note: "Check that the incident write-up names the cause", remindAt: ago(1), firedAt: ago(1), status: "FIRED", snoozeCount: 1 } }));
  await try_("reminder", () => prisma.reminder.create({ data: { workspaceId: ws.id, userId: maya.id, note: "Renew the status page", remindAt: ago(-30) } }));
  // The list of a person's workspaces is cached for a minute.
  await maya.page.waitForTimeout(Math.max(0, 62_000 - (Date.now() - started)));

  const base = `/workspace/${ws.id}`, out: Record<string, unknown> = {};
  for (const [w, h] of SIZES) {
    const p = await maya.context.newPage();
    await p.setViewportSize({ width: w, height: h });
    await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    const settle = async () => { await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(700); await motionSettled(p); };
    const go = async (url: string) => { await p.goto(url); await p.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => console.log("no heading", url)); await settle(); };
    const both = async (name: string, fullPage = false) => {
      for (const colorScheme of ["light", "dark"] as const) {
        await p.emulateMedia({ colorScheme, reducedMotion: "reduce" }); await p.waitForTimeout(250);
        await p.screenshot({ path: `${OUT}/${name}-${w}-${colorScheme}.png`, fullPage });
        if (w === 1440 || w === 390) out[`${name}-${w}-${colorScheme}-axe`] = await audit(p).catch((e: Error) => [e.message.slice(0, 200)]);
      }
      out[`${name}-${w}`] = await p.evaluate(facts);
      await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      writeFileSync(`${OUT}/facts.json`, JSON.stringify(out, null, 1));
    };
    const step = (name: string, run: () => Promise<void>) => run().catch((e: Error) => console.log("STEP", name, w, e.message.slice(0, 300)));
    await step("channel", async () => {
      await go(`${base}/c/${incidents.id}`); await both("channel");
      await p.evaluate(() => scrollTo(0, 0)); await settle(); await both("channel-top");
      await p.getByRole("button", { name: "Channel details", exact: true }).click(); await settle(); await both("channel-details"); await p.keyboard.press("Escape");
    });
    await step("reply", async () => {
      const article = p.getByRole("article", { name: /^Message from Lee Chen/ }).last(); await article.hover();
      await article.getByRole("button", { name: /^Reply to/ }).click(); await p.getByRole("textbox", { name: /^Message/ }).fill("Thank you. I will read it now."); await settle(); await both("channel-reply");
    });
    await step("direct", async () => { await go(`${base}/c/${direct.id}`); await both("direct"); });
    await step("group", async () => { await go(`${base}/c/${group.id}`); await both("group"); });
    await step("private", async () => { await go(`${base}/c/${quiet.id}`); await both("private"); });
    await step("channels", async () => { await go(`${base}/channels`); await both("channels", true); });
    await step("inbox", async () => { await p.getByRole("button", { name: /^(Inbox|Notifications), / }).filter({ visible: true }).first().click(); await settle(); await both("inbox"); await p.keyboard.press("Escape"); });
    await step("search", async () => { await go("/search"); await both("search-empty", true); await go("/search?q=sessions"); await both("search", true); });
    await step("palette", async () => { await p.keyboard.press("Control+k"); await settle(); await both("palette"); await p.keyboard.press("Escape"); });
    await step("ask", async () => {
      await p.evaluate(() => sessionStorage.clear()).catch(() => undefined);
      await go(`${base}/ask`); await both("ask-empty", true);
      await p.getByRole("textbox", { name: /^Ask about/ }).fill("What did we decide about sessions in Redis?"); await p.keyboard.press("Enter");
      await p.getByText("Ask next").waitFor({ timeout: 20_000 }).catch(() => console.log("no answer")); await settle(); await both("ask", true);
    });
    await step("catch-up", async () => { await go(`${base}/catch-up`); await p.waitForTimeout(2_500); await both("catch-up", true); });
    await step("scheduled", async () => { await go("/scheduled"); await both("scheduled", true); await go("/scheduled/reminders"); await both("reminders", true); });
    await step("actions", async () => { await go("/action-items"); await both("action-items", true); });
    await p.close();
  }
});
