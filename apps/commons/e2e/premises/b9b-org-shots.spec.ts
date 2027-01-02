// TEMPORARY: pictures of settings, people, sign-in and public pages. Removed before merge.
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, type Page } from "@playwright/test";
import { db, sharedWorkspace, signInAgain, signUp } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";
import { motionSettled } from "../helpers/motion";

test.describe.configure({ retries: 0 });
test.setTimeout(1_500_000);
const OUT = "test-results-shots/b9b-org-shots";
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
        const tallRows = [...document.querySelectorAll("main table tbody tr")].filter((r) => r.getBoundingClientRect().height > 60 || [...r.querySelectorAll("th,td")].some((c) => c.scrollWidth > c.clientWidth + 1)).map((r) => `${r.textContent?.slice(0, 40)} ${Math.round(r.getBoundingClientRect().height)}`);
        const heights = [...new Set([...document.querySelectorAll("main table tbody tr")].map((r) => Math.round(r.getBoundingClientRect().height)))];
        return { tallRows, heights, broken, sideways: document.documentElement.scrollWidth - innerWidth, out, small };
      });
      if (wide.sideways > 0 || wide.out.length || wide.small.length || wide.broken.length || wide.tallRows.length || wide.heights.length) log[`${name}-${w}`] = wide;
    }
  } catch (error) { log[`${name}-error`] = String(error).slice(0, 400); }
  writeFileSync(`${OUT}/log-${test.info().title.replaceAll(" ", "-")}.json`, JSON.stringify(log, null, 1));
}

// The menu of an item open, then one of its dialogs, at a desktop and a phone.
async function act(page: Page, name: string, url: string, item: string, action: string) {
  for (const [w, h, colorScheme] of [[1440, 900, "light"], [820, 1180, "dark"], [390, 844, "light"], [390, 844, "dark"]] as const) {
    try {
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(url);
      const menu = page.getByRole("button", { name: `Actions for ${item}`, exact: true });
      await menu.click({ timeout: 15_000 });
      await page.getByRole("menuitem").first().waitFor({ timeout: 5_000 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/${name}-menu-${w}-${colorScheme}.png` });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await chooseRowAction(page, item, action);
      await page.getByRole("dialog").waitFor({ timeout: 5_000 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/${name}-dialog-${w}-${colorScheme}.png` });
    } catch (error) { log[`${name}-act-${w}-${colorScheme}`] = String(error).slice(0, 400); }
  }
}

async function team(browser: Parameters<typeof signUp>[0]) {
  mkdirSync(OUT, { recursive: true });
  const maya = await signUp(browser, "Maya"), sam = await signUp(browser, "Sam"), lee = await signUp(browser, "Lee"), gus = await signUp(browser, "Gus");
  const prisma = await db();
  for (const [who, name] of [[maya, "Maya Okafor"], [sam, "Sam Adeyemi"], [lee, "Wilhelmina Oluwaseun Featherstonehaugh-Montgomery of the Platform Team"], [gus, "Gus Lindqvist-Andersson"]] as const) await prisma.user.update({ where: { id: who.id }, data: { name } });
  const ws = await sharedWorkspace(maya, sam, lee);
  await prisma.workspace.update({ where: { id: ws.id }, data: { name: "Platform engineering and everything else that nobody else wants to own" } });
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: ws.id, userId: sam.id } }, data: { role: "ADMIN" } });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: gus.id, role: "GUEST", guestExpiresAt: ahead(6) } as never });
  return { maya, sam, lee, gus, ws, prisma };
}

test("workspace", async ({ browser }) => {
  const { maya, sam, lee, gus, ws, prisma } = await team(browser);
  const channel = await prisma.conversation.create({ data: { workspaceId: ws.id, kind: "PUBLIC_CHANNEL", name: "launch", topic: "Shipping the beta", createdById: maya.id, createdByLabel: "Maya Okafor", memberCount: 3 } });
  for (const who of [maya, sam, lee]) await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: ws.id, userId: who.id } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: sam.id, title: "Which queue should notifications use once the launch is done and everyone is back?", body: "BullMQ on Railway, or Vercel Queues? We need retries and a dead-letter queue." } });
  await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: maya.id, title: "Where should sessions live?", body: "We already run Redis." } });
  const decision = async (question: string, data: object) => prisma.decision.create({ data: { workspaceId: ws.id, sourceWorkspaceId: ws.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, question, outcome: "Vercel Queues, with retries and a dead-letter topic.", rationale: "No extra service.", idempotencyKey: randomUUID(), ...data } });
  const decided = await decision("Sessions live in Redis", { status: "DECIDED", decidedAt: new Date(), number: 1 });
  await decision("Use Vercel Queues for notifications", { status: "PROPOSED", number: 2 });
  const doc = await prisma.page.create({ data: { workspaceId: ws.id, position: "a0", title: "Press kit", createdById: maya.id, createdByLabel: "Maya Okafor", ownerId: maya.id, lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: "Maya Okafor" } });
  for (const data of [{ kind: "CHANNEL", conversationId: channel.id, access: "PARTICIPATE" }, { kind: "DECISION", decisionId: decided.id, access: "PARTICIPATE" }, { kind: "PAGE", pageId: doc.id, access: "READ" }]) await prisma.guestGrant.create({ data: { workspaceId: ws.id, userId: gus.id, grantedById: maya.id, ...data } as never }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.workspaceInvite.create({ data: { workspaceId: ws.id, createdById: maya.id, tokenHash: randomUUID(), role: "MEMBER", name: "Design team and their contractors for the spring launch, second try", maxUses: 10, uses: 3, expiresAt: ahead(7) } });
  await prisma.workspaceInvite.create({ data: { workspaceId: ws.id, createdById: maya.id, tokenHash: randomUUID(), role: "GUEST", email: "nina.vendor@example.test", guestGrants: [{ kind: "CHANNEL", targetId: channel.id, access: "PARTICIPATE" }], guestExpiresAt: ahead(30), maxUses: 1, expiresAt: ahead(7) } });
  const makeTeam = async (name: string, handle: string, description: string, people: string[], lead?: string) => { const t = await prisma.team.create({ data: { workspaceId: ws.id, name, handle, description, createdById: maya.id, createdByLabel: "Maya Okafor" } }); await prisma.teamMember.createMany({ data: people.map((userId) => ({ teamId: t.id, workspaceId: ws.id, userId, isLead: userId === lead })) }); return t; };
  const infra = await makeTeam("Infrastructure", "infrastructure", "Queues, sessions and the database.", [maya.id, sam.id], sam.id);
  await makeTeam("Design systems, accessibility and all that people see first", "design-systems-accessibility", "How Commons looks and reads.", [lee.id, maya.id], lee.id);
  await makeTeam("Support", "support", "The first answer to every question.", [sam.id]);
  await prisma.decision.update({ where: { id: decided.id }, data: { teamId: infra.id } });
  await prisma.workspaceDomain.create({ data: { workspaceId: ws.id, domain: `d${ws.id.slice(-8)}.example.test`, token: randomUUID(), verifiedAt: new Date(), lastCheckedAt: new Date(), checkUntil: ahead(1) } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.workspaceDomain.create({ data: { workspaceId: ws.id, domain: `mail.d${ws.id.slice(-8)}.example.test`, token: randomUUID(), checkUntil: ahead(1) } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  await prisma.ssoConnection.create({ data: { workspaceId: ws.id, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:test", testedAt: new Date(), testedEmail: "maya@example.test" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  for (const [kind, name, lastFour] of [["WORKSPACE", "Status page that reads every decision for the quarterly report", "x7Qk"], ["SCIM", "Directory", "p2Lm"]] as const) await prisma.apiToken.create({ data: { id: `w${randomUUID().slice(0, 11)}`, kind, name, workspaceId: ws.id, scopes: kind === "SCIM" ? [] : ["read"], secretHash: randomUUID(), lastFour, createdById: maya.id, createdByLabel: "Maya Okafor" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  const endpoint = await prisma.webhookEndpoint.create({ data: { workspaceId: ws.id, url: "https://hooks.example.com/commons/decisions", description: "Posts decisions to the status page", events: ["decision.finalized", "decision.superseded", "discussion.created"], secretSealed: "v1:test", createdById: maya.id, createdByLabel: "Maya Okafor" } });
  await prisma.webhookEndpoint.create({ data: { workspaceId: ws.id, url: "https://old.example.com/a-much-longer-address/that-goes-on/for-a-while", events: ["decision.finalized"], secretSealed: "v1:test", enabled: false, disabledAt: new Date(), createdById: maya.id, createdByLabel: "Maya Okafor" } });
  for (const [type, status, code] of [["decision.finalized", "DELIVERED", 200], ["discussion.created", "FAILED", 500], ["decision.superseded", "DELIVERED", 204]] as const) { const event = await prisma.webhookEvent.create({ data: { id: `evt_${randomUUID()}`, workspaceId: ws.id, type, payload: {} } }); await prisma.webhookDelivery.create({ data: { endpointId: endpoint.id, eventId: event.id, status, attempts: 1, lastStatusCode: code, lastDurationMs: 184, deliveredAt: status === "DELIVERED" ? new Date() : null } }).catch((error: Error) => { log.seed = error.message.slice(-300); }); }
  for (const [area, action, targetType, targetLabel] of [["ACCESS", "GUEST_INVITED", "INVITE", "nina.vendor@example.test"], ["ACCESS", "POLICY_CHANGED", "POLICY", "Finalize decisions"], ["INTEGRATIONS", "WEBHOOK_CREATED", "WEBHOOK", "hooks.example.com"], ["SECURITY", "DOMAIN_VERIFIED", "DOMAIN", "example.test"], ["DATA", "WORKSPACE_EXPORTED", "WORKSPACE", "Platform"]] as const) await prisma.auditEvent.create({ data: { workspaceId: ws.id, actorType: "USER", actorUserId: maya.id, actorLabel: "Maya Okafor", actorRole: "OWNER", area, action, targetType, targetLabel, ip: "203.0.113.7", device: "Chrome on Windows" } }).catch((error: Error) => { log.seed = error.message.slice(-300); });
  const note = (error: Error) => { log[`seed-${Object.keys(log).length}`] = error.message.slice(-300); };
  await prisma.capabilityGrant.create({ data: { workspaceId: ws.id, capability: "FINALIZE_DECISION", teamId: infra.id, scope: "TEAM_OWN", createdById: maya.id } }).catch(note);
  await prisma.capabilityGrant.create({ data: { workspaceId: ws.id, capability: "FINALIZE_DECISION", userId: lee.id, createdById: maya.id } }).catch(note);
  await prisma.importJob.create({ data: { workspaceId: ws.id, createdById: maya.id, createdByLabel: "Maya Okafor", kind: "NOTION", name: "Notion export of the whole company handbook, third attempt with images.zip", status: "COMPLETED", expected: { pages: 120 }, created: { pages: 118, folders: 7 }, completedAt: new Date() } }).catch(note);
  await prisma.importJob.create({ data: { workspaceId: ws.id, createdById: maya.id, createdByLabel: "Maya Okafor", kind: "MARKDOWN", name: "notes.zip", status: "UNDONE", expected: { pages: 3 }, created: { pages: 3 }, completedAt: new Date(), undoneAt: new Date() } }).catch(note);
  for (const status of ["READY", "EXPIRED", "FAILED"] as const) await prisma.workspaceExport.create({ data: { workspaceId: ws.id, kind: "WORKSPACE", status, requestedById: maya.id, requestedByLabel: "Maya Okafor", ...(status === "READY" ? { sizeBytes: 3_400_000, key: randomUUID() } : {}), completedAt: new Date(), expiresAt: ahead(6) } as never }).catch(note);
  for (const fileName of ["launch-plan-with-every-screen-and-the-notes-from-the-last-three-meetings-final-v7.pdf", "logo.svg"]) await prisma.attachment.create({ data: { workspaceId: ws.id, uploaderId: lee.id, key: `files/${ws.id}/${randomUUID()}`, fileName, contentType: "application/pdf", size: 4_800_000, status: "ATTACHED", discussionId: discussion.id, attachedAt: new Date() } as never }).catch(note);
  await prisma.apiToken.create({ data: { id: `p${randomUUID().slice(0, 11)}`, kind: "PERSONAL", name: "My release script that posts what shipped every Friday", scopes: ["read", "decisions:write"], allWorkspaces: true, userId: maya.id, secretHash: randomUUID(), lastFour: "9kTz", createdById: maya.id, createdByLabel: "Maya Okafor" } as never }).catch(note);
  await prisma.conversationTeam.create({ data: { conversationId: channel.id, workspaceId: ws.id, teamId: infra.id } as never }).catch(note);
  const again = await signInAgain(browser, maya);
  await again.context.close();
  // The workspace list is cached for a minute.
  await maya.page.waitForTimeout(61_000);
  const base = `/workspace/${ws.id}`, s = `${base}/settings`;
  for (const [name, url] of [["members", `${base}/members`], ["ws-settings", s], ["guests", `${s}/guests`], ["two-step-rule", `${s}/two-step`], ["overview", base], ["teams", `${base}/teams`], ["team", `${base}/teams/infrastructure`], ["org-teams", `${s}/teams`], ["permissions", `${s}/permissions`], ["audit", `${s}/audit`], ["webhooks", `${s}/webhooks`], ["webhook", `${s}/webhooks/${endpoint.id}`], ["api", `${s}/api`], ["sso", `${s}/sso`], ["scim", `${s}/scim`], ["imports", `${s}/imports`], ["ws-data", `${s}/data`]] as const) await shoot(maya.page, name, url);
  for (const [name, url] of [["your-workspaces", "/settings/workspaces"], ["your-tokens", "/settings/api-tokens"], ["security", "/settings/security"], ["sessions", "/settings/security/sessions"], ["security-log", "/settings/security/log"]] as const) await shoot(maya.page, name, url);
  const lee2 = "Wilhelmina Oluwaseun Featherstonehaugh-Montgomery of the Platform Team";
  await act(maya.page, "members", `${base}/members`, lee2, "Change role");
  await act(maya.page, "members-remove", `${base}/members`, lee2, "Remove member");
  await act(maya.page, "teams", `${base}/teams`, "Design systems, accessibility and all that people see first", "Archive team");
  await act(maya.page, "permissions", `${s}/permissions`, "“Finalize decisions”", "Change role");
  await act(maya.page, "webhooks", `${s}/webhooks`, "Posts decisions to the status page", "Rotate secret");
  await act(maya.page, "imports", `${s}/imports`, "notes.zip", "View details");
  await act(maya.page, "your-tokens", "/settings/api-tokens", "My release script that posts what shipped every Friday", "Revoke token");
  await shoot(gus.page, "shared", `${base}/shared`);
});
