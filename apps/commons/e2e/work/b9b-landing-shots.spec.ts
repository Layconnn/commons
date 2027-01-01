// TEMPORARY: the pictures in public/landing, retaken from the new design. Removed before merge.
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signInAgain, signUp } from "../helpers/live";
import { motionSettled } from "../helpers/motion";

test.describe.configure({ retries: 0 });
test.setTimeout(400_000);
const OUT = "test-results-shots/landing";
const ago = (days: number, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);

test("landing pictures", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), sam = await signUp(browser, "Sam"), lee = await signUp(browser, "Lee");
  const prisma = await db();
  await signInAgain(browser, maya);
  const phone = await prisma.userSession.findFirstOrThrow({ where: { userId: maya.id }, orderBy: { createdAt: "desc" } });
  await prisma.userSession.update({ where: { id: phone.id }, data: { device: "Safari on iPhone" } });
  for (const [who, name] of [[maya, "Maya Okafor"], [sam, "Sam Adeyemi"], [lee, "Lee Chen"]] as const) await prisma.user.update({ where: { id: who.id }, data: { name, username: name.split(" ")[0]!.toLowerCase() } });
  for (const name of ["Research", "Marketing"]) { const other = await sharedWorkspace(maya); await prisma.workspace.update({ where: { id: other.id }, data: { name } }); }
  const ws = await sharedWorkspace(maya, sam, lee);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.id, title: "Which queue should notifications use?", body: "BullMQ on Railway, or Vercel Queues? We need retries and a dead-letter queue.", createdAt: ago(2), editCount: 1 } });
  await prisma.discussionRevision.create({ data: { workspaceId: ws.id, discussionId: discussion.id, version: 1, title: "Which queue for notifications?", body: "BullMQ or Vercel Queues?", editedById: sam.id, editorLabel: "Sam Adeyemi", createdAt: ago(1, 20) } });
  const comment = await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId: lee.id, body: "Vercel Queues keeps us at $0 and the worker code is shared.", createdAt: ago(1, 4) } });
  await prisma.comment.create({ data: { workspaceId: ws.id, discussionId: discussion.id, authorId: maya.id, body: "Agreed. I have written it up as a proposal.", createdAt: ago(1) } });
  const people = { maya: [maya.id, "Maya Okafor"], sam: [sam.id, "Sam Adeyemi"] } as const;
  const record = async (by: keyof typeof people, number: number, created: Date, fields: { question: string; outcome: string; rationale: string; alternatives?: string; followUp?: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED"; decidedAt?: Date; supersededAt?: Date }) => {
    const [id, label] = people[by];
    const decision = await prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: id, createdByLabel: label, ownerId: id, number, createdAt: created, version: fields.status === "PROPOSED" ? 1 : fields.status === "DECIDED" ? 2 : 3, idempotencyKey: randomUUID(), ...fields } });
    const { question, outcome, rationale, alternatives, followUp } = fields;
    const revision = (version: number, action: "CREATE" | "FINALIZE" | "SUPERSEDE", status: "PROPOSED" | "DECIDED" | "SUPERSEDED", createdAt: Date) => prisma.decisionRevision.create({ data: { decisionId: decision.id, version, action, actorUserId: id, actorLabel: label, question, outcome, rationale, alternatives, followUp, status, ownerId: id, ownerLabel: label, createdAt } });
    await revision(1, "CREATE", "PROPOSED", created);
    if (fields.decidedAt) await revision(2, "FINALIZE", "DECIDED", fields.decidedAt);
    if (fields.supersededAt) await revision(3, "SUPERSEDE", "SUPERSEDED", fields.supersededAt);
    return decision;
  };
  const old = await record("sam", 1, ago(62), { question: "Use BullMQ for notifications", outcome: "BullMQ on Railway, one worker.", rationale: "Mature retries and a dashboard.", alternatives: "Vercel Queues; a cron job.", status: "SUPERSEDED", decidedAt: ago(60), supersededAt: ago(3) });
  await record("maya", 2, ago(20), { question: "Adopt Playwright for end-to-end tests", outcome: "Playwright, run on every pull request.", rationale: "One tool for every browser we support.", status: "DECIDED", decidedAt: ago(18) });
  const moved = await record("maya", 3, ago(4), { question: "Move notifications to Vercel Queues", outcome: "Vercel Queues, with retries and a dead-letter topic.", rationale: "Railway's free tier ended; Vercel Queues keeps us at $0 and the worker code is shared.", alternatives: "Pay for Railway; Upstash QStash.", followUp: "Move the digest job next; remove the Railway worker after a week.", status: "DECIDED", decidedAt: ago(3) });
  await prisma.decisionSupersession.create({ data: { workspaceId: ws.id, previousDecisionId: old.id, replacementDecisionId: moved.id, reason: "Railway's free tier ended; replaced by Vercel Queues.", authorizedById: maya.id, authorizedByLabel: "Maya Okafor", createdAt: ago(3) } });
  const proposal = await record("maya", 4, ago(0, 5), { question: "Use Vercel Queues for emails", outcome: "Vercel Queues, with retries and a dead-letter topic.", rationale: "No extra service; free at our volume; the worker code is shared.", alternatives: "BullMQ on Railway.", status: "PROPOSED" });
  for (const [who, label, state] of [[sam, "Sam Adeyemi", "APPROVED"], [lee, "Lee Chen", "PENDING"]] as const) await prisma.decisionReview.create({ data: { workspaceId: ws.id, decisionId: proposal.id, reviewerId: who.id, reviewerLabel: label, requestedById: maya.id, requestedByLabel: "Maya Okafor", state, createdAt: ago(0, 4), ...(state === "APPROVED" ? { respondedAt: ago(0, 2), respondedVersion: 1 } : {}) } });
  for (const [decisionId, position, text] of [[old.id, 0, "Railway keeps its free tier"], [proposal.id, 0, "Vercel Queues stays free at our volume"], [moved.id, 0, "We stay on Vercel"]] as const) await prisma.decisionAssumption.create({ data: { workspaceId: ws.id, decisionId, position, text, ...(decisionId === old.id ? { state: "FAILED" as const, note: "It ended in December." } : {}) } });
  await prisma.decisionDissent.create({ data: { workspaceId: ws.id, decisionId: old.id, authorId: lee.id, authorLabel: "Lee Chen", body: "One worker is one thing that can stop.", createdAt: ago(60) } });
  for (const [title, position] of [["Runbooks", "a0"], ["Onboarding", "a1"]] as const) await prisma.page.create({ data: { workspaceId: ws.id, position, title, createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: "Maya Okafor" } });
  await prisma.notification.create({ data: { recipientUserId: maya.id, actorUserId: lee.id, workspaceId: ws.id, discussionId: discussion.id, commentId: comment.id, type: "MENTION", message: "Lee Chen mentioned you", dedupeKey: randomUUID(), createdAt: ago(0, 3) } });
  await maya.page.waitForTimeout(61_000);

  const page = maya.page;
  const base = `/workspace/${ws.id}`;
  const shot = async (name: string, url: string, prepare?: (page: Page) => Promise<unknown>) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(url);
    await page.locator("h1").first().waitFor({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    await prepare?.(page)?.catch((error: Error) => console.log("prepare", name, error.message.slice(0, 300)));
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.waitForTimeout(400);
      await motionSettled(page);
      await page.screenshot({ path: `${OUT}/${name}-${colorScheme}.png` });
    }
  };
  // Brings a heading to just under the top bar, in the window or in the page's own scrolling part.
  const under = (name: RegExp, room = 96) => (p: Page) => p.getByRole("heading", { name }).first().evaluate((heading, gap) => {
    let box: Element | null = heading.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    (box ?? window).scrollBy({ top: heading.getBoundingClientRect().top - gap, behavior: "instant" });
  }, room);
  await shot("home", "/workspace");
  await shot("decision", `${base}/decisions/${proposal.id}`);
  await shot("discussion", `${base}/discussions/${discussion.id}`);
  await shot("replaced", `${base}/decisions/${old.id}`, under(/^Use BullMQ/));
  await shot("revisions", `${base}/decisions/${moved.id}`, under(/^History$/));
  await shot("search", "/search?q=queue");
  await shot("history", `${base}/discussions/${discussion.id}`, (p) => p.getByRole("button", { name: /^Edited/ }).first().click({ timeout: 5_000 }));
  await shot("sessions", "/settings/security/sessions");
});
