// TEMPORARY: pictures of settings, people, sign-in and public pages. Removed before merge.
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signUp } from "../helpers/live";
import { motionSettled } from "../helpers/motion";

test.describe.configure({ retries: 0 });
test.setTimeout(1_500_000);
const OUT = "test-results-shots";
const SIZES = [[1440, 900], [1280, 800], [820, 1180], [390, 844]] as const;
const log: Record<string, unknown> = {};
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000);

async function shoot(page: Page, name: string, url: string) {
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(url);
    await page.locator("h1").first().waitFor({ timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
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

test("workspace", async ({ browser }) => {
  const { maya, sam, lee, gus, ws, prisma } = await team(browser);
  const channel = await prisma.conversation.create({ data: { workspaceId: ws.id, kind: "PUBLIC_CHANNEL", name: "launch", topic: "Shipping the beta", createdById: maya.id, createdByLabel: "Maya Okafor", memberCount: 3 } });
  for (const who of [maya, sam, lee]) await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: ws.id, userId: who.id } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.id, title: "Which queue should notifications use?", body: "BullMQ on Railway, or Vercel Queues? We need retries and a dead-letter queue." } });
  await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "Where should sessions live?", body: "We already run Redis." } });
  const decision = async (question: string, data: object) => prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, question, outcome: "Vercel Queues, with retries and a dead-letter topic.", rationale: "No extra service.", idempotencyKey: randomUUID(), ...data } });
  const decided = await decision("Sessions live in Redis", { status: "DECIDED", decidedAt: new Date(), number: 1 });
  await decision("Use Vercel Queues for notifications", { status: "PROPOSED", number: 2 });
  const doc = await prisma.page.create({ data: { workspaceId: ws.id, position: "a0", title: "Press kit", createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: "Maya Okafor" } });
  for (const data of [{ kind: "CHANNEL", conversationId: channel.id, access: "PARTICIPATE" }, { kind: "DECISION", decisionId: decided.id, access: "PARTICIPATE" }, { kind: "PAGE", pageId: doc.id, access: "READ" }]) await prisma.guestGrant.create({ data: { workspaceId: ws.id, userId: gus.id, grantedById: maya.id, ...data } as never }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.workspaceInvite.create({ data: { workspaceId: ws.id, createdById: maya.id, tokenHash: randomUUID(), role: "MEMBER", name: "Design team", maxUses: 10, uses: 3, expiresAt: ahead(7) } });
  await prisma.workspaceInvite.create({ data: { workspaceId: ws.id, createdById: maya.id, tokenHash: randomUUID(), role: "GUEST", email: "nina.vendor@example.test", guestGrants: [{ kind: "CHANNEL", targetId: channel.id, access: "PARTICIPATE" }], guestExpiresAt: ahead(30), maxUses: 1, expiresAt: ahead(7) } });
  const makeTeam = async (name: string, handle: string, description: string, people: string[], lead?: string) => { const t = await prisma.team.create({ data: { workspaceId: ws.id, name, handle, description, createdById: maya.id, createdByLabel: "Maya Okafor" } }); await prisma.teamMember.createMany({ data: people.map((userId) => ({ teamId: t.id, workspaceId: ws.id, userId, isLead: userId === lead })) }); return t; };
  const infra = await makeTeam("Infrastructure", "infrastructure", "Queues, sessions and the database.", [maya.id, sam.id], sam.id);
  await makeTeam("Design", "design", "How Commons looks and reads.", [lee.id, maya.id], lee.id);
  await makeTeam("Support", "support", "The first answer to every question.", [sam.id]);
  await prisma.decision.update({ where: { id: decided.id }, data: { teamId: infra.id } });
  await prisma.workspaceDomain.create({ data: { workspaceId: ws.id, domain: `d${ws.id.slice(-8)}.example.test`, token: randomUUID(), verifiedAt: new Date(), lastCheckedAt: new Date(), checkUntil: ahead(1) } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.workspaceDomain.create({ data: { workspaceId: ws.id, domain: `mail.d${ws.id.slice(-8)}.example.test`, token: randomUUID(), checkUntil: ahead(1) } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.ssoConnection.create({ data: { workspaceId: ws.id, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:test", testedAt: new Date(), testedEmail: "maya@example.test" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  for (const [kind, name, lastFour] of [["WORKSPACE", "Status page", "x7Qk"], ["SCIM", "Directory", "p2Lm"]] as const) await prisma.apiToken.create({ data: { id: `w${randomUUID().slice(0, 11)}`, kind, name, workspaceId: ws.id, scopes: kind === "SCIM" ? [] : ["read"], secretHash: randomUUID(), lastFour, createdById: maya.id, createdByLabel: "Maya Okafor" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  const endpoint = await prisma.webhookEndpoint.create({ data: { workspaceId: ws.id, url: "https://hooks.example.com/commons/decisions", description: "Posts decisions to the status page", events: ["decision.finalized", "decision.superseded", "discussion.created"], secretSealed: "v1:test", createdById: maya.id, createdByLabel: "Maya Okafor" } });
  await prisma.webhookEndpoint.create({ data: { workspaceId: ws.id, url: "https://old.example.com/a-much-longer-address/that-goes-on/for-a-while", events: ["decision.finalized"], secretSealed: "v1:test", enabled: false, disabledAt: new Date(), createdById: maya.id, createdByLabel: "Maya Okafor" } });
  for (const [type, status, code] of [["decision.finalized", "DELIVERED", 200], ["discussion.created", "FAILED", 500], ["decision.superseded", "DELIVERED", 204]] as const) { const event = await prisma.webhookEvent.create({ data: { id: `evt_${randomUUID()}`, workspaceId: ws.id, type, payload: {} } }); await prisma.webhookDelivery.create({ data: { endpointId: endpoint.id, eventId: event.id, status, attempts: 1, lastStatusCode: code, lastDurationMs: 184, deliveredAt: status === "DELIVERED" ? new Date() : null } }).catch((error: Error) => { log.seed = error.message.slice(-300); }); }
  for (const [area, action, targetType, targetLabel] of [["ACCESS", "GUEST_INVITED", "INVITE", "nina.vendor@example.test"], ["ACCESS", "POLICY_CHANGED", "POLICY", "Finalize decisions"], ["INTEGRATIONS", "WEBHOOK_CREATED", "WEBHOOK", "hooks.example.com"], ["SECURITY", "DOMAIN_VERIFIED", "DOMAIN", "example.test"], ["DATA", "WORKSPACE_EXPORTED", "WORKSPACE", "Platform"]] as const) await prisma.auditEvent.create({ data: { workspaceId: ws.id, actorType: "USER", actorUserId: maya.id, actorLabel: "Maya Okafor", actorRole: "OWNER", area, action, targetType, targetLabel, ip: "203.0.113.7", device: "Chrome on Windows" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  // The workspace list is cached for a minute.
  await maya.page.waitForTimeout(61_000);
  const base = `/workspace/${ws.id}`, s = `${base}/settings`;
  for (const [name, url] of [["members", `${base}/members`], ["ws-settings", s], ["guests", `${s}/guests`], ["two-step-rule", `${s}/two-step`], ["overview", base], ["teams", `${base}/teams`], ["team", `${base}/teams/infrastructure`], ["org-teams", `${s}/teams`], ["permissions", `${s}/permissions`], ["audit", `${s}/audit`], ["webhooks", `${s}/webhooks`], ["webhook", `${s}/webhooks/${endpoint.id}`], ["api", `${s}/api`], ["sso", `${s}/sso`], ["scim", `${s}/scim`], ["imports", `${s}/imports`], ["ws-data", `${s}/data`]] as const) await shoot(maya.page, name, url);
  await shoot(gus.page, "shared", `${base}/shared`);
  // With the rule on: who has none, and the page in its place for them.
  await prisma.workspace.update({ where: { id: ws.id }, data: { twoStepRequired: true } }).catch((error: Error) => { log.rule = error.message.slice(-300); });
  await maya.page.waitForTimeout(61_000);
  await shoot(sam.page, "two-step-gate", base);
  await prisma.user.update({ where: { id: maya.id }, data: { totpEnabledAt: new Date(), totpSecret: "v1:test" } });
  await shoot(maya.page, "members-rule", `${base}/members`);
  await shoot(maya.page, "guests-rule", `${s}/guests`);
  await shoot(maya.page, "two-step-on", "/settings/security/two-step");
});
