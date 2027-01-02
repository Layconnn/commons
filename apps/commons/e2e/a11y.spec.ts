import path from "node:path";
import { gzipSync } from "node:zlib";

import { randomUUID } from "node:crypto";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { db, sharedWorkspace, signUp, type Member } from "./helpers/live";
import { motionSettled } from "./helpers/motion";
import { chooseRowAction } from "./helpers/rowActions";

// Every signed-in page passes axe's WCAG 2.2 AA rules in light and dark
// (dashboard redesign, #177). Runs against the production build like the
// smoke journey, so CI keeps the audit from regressing.
// axe-core is a direct dev dependency, linked into this package's node_modules.
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> };

async function audit(page: Page, path: string, ready?: () => Promise<void>) {
  await page.goto(path);
  await expect(page.getByRole("main")).toBeVisible();
  // Landing pages keep a connection open, so network idle may never come.
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
  if (ready) await ready();
  return auditHere(page);
}

// Audits the page as it is now (an open dialog, a switched tab).
async function auditHere(page: Page) {
  await page.addScriptTag({ path: axeSource });
  await motionSettled(page);
  const violations = await page.evaluate(async () => {
    const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
      .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => ({ id: violation.id, impact: violation.impact, help: violation.help, targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")) }));
  });
  return violations;
}

test("landing pages meet WCAG 2.2 AA in light and dark", async ({ page }) => {
  // Each landing page joins this list as it ships (landing pages PRD, NFR-2).
  test.setTimeout(240_000);
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const path of ["/", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy", "/developers", "/premises"]) {
      for (const violation of await audit(page, path)) {
        problems.push(`${colorScheme} ${path}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
      }
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("sign-in pages, with the Google and GitHub buttons and their messages, meet WCAG 2.2 AA in light and dark", async ({ page }) => {
  // Google and GitHub sign-in FRD, NFR-4; Choose your username is audited in
  // e2e/oauth.spec.ts, since it needs a provider flow to reach.
  test.setTimeout(120_000);
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const path of ["/login", "/register", "/login?error=cancelled&provider=google", "/register?error=unverified_email&provider=github"]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
      for (const violation of await audit(page, path)) {
        problems.push(`${colorScheme} ${path}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
      }
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("signed-in pages meet WCAG 2.2 AA in light and dark", async ({ page }) => {
  // Every signed-in page, light and dark: grows with each new page.
  test.setTimeout(180_000);
  const id = unique();

  await page.goto("/register");
  await page.getByLabel("Email").fill(`a11y_${id}@example.test`);
  await page.getByLabel("Username").fill(`a11y_${id}`);
  await page.getByLabel("Password", { exact: true }).fill(`a11y-password-${id}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/workspace$/);

  await page.getByRole("main").getByRole("button", { name: "Create a workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a workspace" });
  await dialog.getByLabel("Workspace name").fill(`A11y ${id}`);
  await dialog.getByLabel("Workspace address").fill(`a11y-${id}`);
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/workspace\/[a-z0-9]+$/);
  const workspace = new URL(page.url()).pathname;

  await page.getByRole("link", { name: "Start a discussion" }).click();
  const composer = page.getByRole("region", { name: "New discussion" });
  await composer.getByLabel("Title").fill(`Which queue for ${id}?`);
  await composer.getByLabel("Context").fill("Comparing hosted queues against running our own.");
  await composer.getByRole("button", { name: "Publish discussion" }).click();
  await page.getByRole("link", { name: `Open Which queue for ${id}?` }).click();
  const discussion = new URL(page.url()).pathname;

  const pages = [
    "/workspace", workspace, `${workspace}/discussions`, discussion, `${workspace}/decisions`,
    `${workspace}/members`, `${workspace}/settings`, `${workspace}/settings/permissions`, "/search?q=queue", "/saved", "/settings", "/settings/account",
    "/settings/account/profile", "/settings/account/password", "/settings/account/data", "/settings/account/email", "/settings/notifications", "/settings/notifications/digest", "/settings/notifications/kinds", "/settings/notifications/workspaces", "/settings/workspaces", "/settings/security", "/settings/security/sessions", "/settings/security/two-step", "/settings/security/log", "/settings/appearance", "/settings/api-tokens",
  ];
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const path of pages) {
      for (const violation of await audit(page, path)) {
        problems.push(`${colorScheme} ${path.replace(/c[a-z0-9]{24}/g, ":id")}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
      }
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("signature depth screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // Signature depth FRD, NFR-4: the record with an options matrix, badges,
  // assumptions, dissent, links and follow-through history; the timeline,
  // health board and graph (and its list alternative), light and dark.
  test.setTimeout(180_000);
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Background jobs", body: "Jobs time out under load." } });
  const decision = (question: string, data: Record<string, unknown> = {}) => prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id, question, idempotencyKey: `a11y-${randomUUID()}`, ...data,
    },
  });
  const queue = await decision("Use BullMQ for background jobs", {
    type: "ADR", templateFields: { context: "Jobs time out under load and retries are manual." }, outcome: "BullMQ on the existing Redis.",
    status: "DECIDED", decidedAt: new Date(), confidence: "HIGH", reversibility: "COSTLY",
    optionsMatrix: {
      criteria: [{ id: "cost", label: "Cost", weight: 3 }, { id: "ops", label: "Operations", weight: 2 }],
      options: [{ id: "bull", label: "BullMQ", scores: { cost: 5, ops: 3 } }, { id: "hosted", label: "Hosted queue", scores: { cost: 2, ops: 5 } }],
      chosenOptionId: "bull",
    },
    revisitAt: new Date(Date.now() - 2 * 86_400_000),
  });
  const redis = await decision("Keep Redis on one node", { status: "DECIDED", decidedAt: new Date() });
  await prisma.decisionAssumption.create({ data: { workspaceId: workspace.id, decisionId: queue.id, position: 0, text: "Redis stays available", state: "FAILED", note: "One outage in May." } });
  await prisma.decisionDissent.create({ data: { workspaceId: workspace.id, decisionId: queue.id, authorId: sam.id, authorLabel: "Sam", body: "A hosted queue would save us the pager." } });
  await prisma.decisionLink.create({ data: { workspaceId: workspace.id, fromId: queue.id, toId: redis.id, type: "DEPENDS_ON", createdById: maya.id, createdByLabel: "Maya" } });
  await prisma.decisionOutcome.create({ data: { workspaceId: workspace.id, decisionId: redis.id, actorId: maya.id, actorLabel: "Maya", result: "PARTLY", learning: "Fine until the first outage.", nextStep: "KEEP" } });

  const page = maya.page;
  const base = `/workspace/${workspace.id}/decisions`;
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const [name, path] of [["record", `${base}/${queue.id}`], ["record with outcome", `${base}/${redis.id}`], ["timeline", `${base}/timeline`], ["health", `${base}/health`], ["graph", `${base}/graph`]] as const) {
      for (const violation of await audit(page, path)) {
        problems.push(`${colorScheme} ${name}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
      }
    }
    // The graph's list alternative (FR-32).
    await page.getByRole("tab", { name: "List" }).click();
    await page.addScriptTag({ path: axeSource });
    await motionSettled(page);
    const listViolations = await page.evaluate(async () => {
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${violation.id} (${violation.impact}) ${violation.help}`);
    });
    problems.push(...listViolations.map((violation) => `${colorScheme} graph list: ${violation}`));
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("real-time screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // Real time FRD, NFR-4 and FR-34: a channel with a poll card, Channel
  // details, a direct message, Browse channels, New message, the Scheduled
  // and Reminders lists and the push devices settings, light and dark.
  test.setTimeout(240_000);
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const name = `launch-${workspace.id.slice(-6)}`;
  const channel = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "PUBLIC_CHANNEL", name, topic: "Shipping the beta", createdById: maya.id, createdByLabel: "Maya", memberCount: 2, lastMessageAt: new Date() } });
  const direct = await prisma.conversation.create({ data: { workspaceId: workspace.id, kind: "DIRECT", dmKey: [maya.id, sam.id].sort().join(","), createdById: maya.id, createdByLabel: "Maya", memberCount: 2, lastMessageAt: new Date() } });
  await prisma.conversationMember.createMany({
    data: [channel, direct].flatMap((conversation) => [maya, sam].map((member) => ({ conversationId: conversation.id, workspaceId: workspace.id, userId: member.id }))),
  });
  const message = (conversationId: string, author: typeof maya, body: string, kind: "USER" | "POLL" = "USER") =>
    prisma.message.create({ data: { workspaceId: workspace.id, conversationId, authorId: author.id, authorLabel: author.name, kind, body } });
  const friday = await message(channel.id, sam, "Shall we ship on **Friday**?");
  await message(channel.id, maya, "Friday works if QA signs off.");
  const pollLine = await message(channel.id, sam, "Which day for the launch?", "POLL");
  const poll = await prisma.poll.create({
    data: {
      workspaceId: workspace.id, conversationId: channel.id, messageId: pollLine.id, question: "Which day for the launch?", createdById: sam.id, createdByLabel: "Sam",
      options: { create: [{ position: 0, label: "Thursday" }, { position: 1, label: "Friday" }] },
    },
    include: { options: { orderBy: { position: "asc" } } },
  });
  await prisma.pollVote.create({ data: { pollId: poll.id, optionId: poll.options[1]!.id, userId: sam.id } });
  await message(direct.id, sam, "Lunch after the demo?");
  await prisma.scheduledMessage.create({ data: { workspaceId: workspace.id, authorId: maya.id, conversationId: channel.id, body: "Reminder: demo at 3.", sendAt: new Date(Date.now() + 86_400_000), timeZone: "UTC" } });
  await prisma.reminder.create({ data: { workspaceId: workspace.id, userId: maya.id, messageId: friday.id, note: "Check QA", remindAt: new Date(Date.now() + 86_400_000) } });

  const page = maya.page;
  const base = `/workspace/${workspace.id}`;
  const pollCard = page.getByRole("region", { name: /Which day for the launch\?/ });
  const problems: string[] = [];
  const report = (colorScheme: string, screen: string, violations: Awaited<ReturnType<typeof auditHere>>) => {
    for (const violation of violations) problems.push(`${colorScheme} ${screen}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    report(colorScheme, "channel with a poll", await audit(page, `${base}/c/${channel.id}`, () => expect(pollCard).toBeVisible()));
    // Channel details, opened from the header.
    await page.getByRole("button", { name: "Channel details", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `#${name}` })).toBeVisible();
    report(colorScheme, "channel details", await auditHere(page));
    await page.keyboard.press("Escape");
    report(colorScheme, "direct message", await audit(page, `${base}/c/${direct.id}`, () => expect(page.getByRole("article", { name: /^Message from Sam at / }).filter({ hasText: "Lunch after the demo?" })).toBeVisible()));
    for (const [screen, path] of [["browse channels", `${base}/channels`], ["new message", `${base}/c/new`], ["scheduled", "/scheduled"], ["reminders", "/scheduled/reminders"], ["devices", "/settings/notifications/devices"]] as const) {
      report(colorScheme, screen, await audit(page, path));
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("knowledge screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // Knowledge FRD, NFR-4: the pages browser, templates, a page with every
  // kind of block (header, share dialog, history and a version compared with
  // the page, the meeting panel), a database as a table and as a board, and
  // My action items, light and dark.
  test.setTimeout(240_000);
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const { createJiti } = await import("jiti");
  const { stateFromJson } = await createJiti(__filename).import<typeof import("../lib/pages/schema")>("../lib/pages/schema/index.ts");

  const text = (value: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
  const p = (blockId: string, ...content: object[]) => ({ type: "paragraph", attrs: { blockId }, content });
  const today = new Date().toISOString().slice(0, 10);
  type PageJson = Parameters<typeof stateFromJson>[0];
  const content: PageJson = {
    type: "doc",
    content: [
      { type: "heading", attrs: { blockId: "h1", level: 2 }, content: [text("Why Monday")] },
      p("p1", text("Ship on "), text("Monday", [{ type: "bold" }]), text(" with "), { type: "mention", attrs: { id: sam.id, label: sam.name } }, text(", see "), text("the brief", [{ type: "link", attrs: { href: "https://example.com" } }]), text(".")),
      { type: "bulletList", attrs: { blockId: "ul" }, content: [{ type: "listItem", attrs: { blockId: "li" }, content: [p("lip", text("QA signs off"))] }] },
      { type: "orderedList", attrs: { blockId: "ol" }, content: [{ type: "listItem", attrs: { blockId: "oi" }, content: [p("oip", text("Freeze on Friday"))] }] },
      { type: "blockquote", attrs: { blockId: "q" }, content: [p("qp", text("Small batches ship sooner."))] },
      { type: "callout", attrs: { blockId: "c", emoji: "💡" }, content: [p("cp", text("The venue holds 40 people."))] },
      { type: "codeBlock", attrs: { blockId: "code", language: "sh" }, content: [text("pnpm build")] },
      { type: "horizontalRule", attrs: { blockId: "hr" } },
      { type: "details", attrs: { blockId: "d" }, content: [
        { type: "detailsSummary", attrs: { blockId: "ds" }, content: [text("Risks")] },
        { type: "detailsContent", attrs: { blockId: "dc" }, content: [p("dp", text("Weather."))] },
      ] },
      { type: "table", attrs: { blockId: "tb" }, content: [
        { type: "tableRow", attrs: { blockId: "r1" }, content: [
          { type: "tableHeader", attrs: { blockId: "th1" }, content: [p("th1p", text("Vendor"))] },
          { type: "tableHeader", attrs: { blockId: "th2" }, content: [p("th2p", text("Cost"))] },
        ] },
        { type: "tableRow", attrs: { blockId: "r2" }, content: [
          { type: "tableCell", attrs: { blockId: "tc1" }, content: [p("tc1p", text("Acme"))] },
          { type: "tableCell", attrs: { blockId: "tc2" }, content: [p("tc2p", text("10"))] },
        ] },
      ] },
      p("n1", text("Decided: move the launch to Monday")),
      { type: "decisionDraft", attrs: { blockId: "dd" }, content: [text("Hire two designers")] },
      { type: "taskList", attrs: { blockId: "tl" }, content: [
        { type: "taskItem", attrs: { blockId: "t1", checked: false }, content: [p("t1p", { type: "mention", attrs: { id: maya.id, label: maya.name } }, text(" book the venue "), { type: "dateChip", attrs: { date: today } })] },
      ] },
    ],
  };
  const launch = await prisma.page.create({
    data: {
      workspaceId: workspace.id, position: "a0", title: "Launch plan", icon: "🚀", createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id,
      docState: new Uint8Array(stateFromJson(content)), lastEditedAt: new Date(), lastEditedById: maya.id, lastEditedLabel: maya.name,
    },
  });
  await prisma.pageVersion.create({
    data: {
      workspaceId: workspace.id, pageId: launch.id, kind: "NAMED", name: "First draft", seq: 0, title: "Launch plan",
      state: new Uint8Array(gzipSync(stateFromJson({ type: "doc", content: [p("p1", text("Ship on Friday"))] } as PageJson))), editorIds: [maya.id], editorLabels: [maya.name],
      createdById: maya.id, createdByLabel: maya.name, createdAt: new Date(Date.now() - 3_600_000),
    },
  });
  await prisma.pageTask.create({ data: { workspaceId: workspace.id, pageId: launch.id, blockId: "t1", text: `@${maya.name} book the venue ${today}`, assigneeId: maya.id, dueOn: new Date(`${today}T00:00:00.000Z`) } });
  const vendors = await prisma.page.create({
    data: {
      workspaceId: workspace.id, kind: "DATABASE", position: "a1", title: "Vendors", createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id,
      dbSchema: {
        properties: [
          { id: "title", name: "Title", type: "title" },
          { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "New", color: "blue" }, { id: "o_won", label: "Won", color: "green" }] },
          { id: "p_signed", name: "Signed", type: "checkbox" },
          { id: "p_due", name: "Due", type: "date" },
        ],
      },
    },
  });
  await prisma.databaseView.createMany({
    data: [
      { workspaceId: workspace.id, databaseId: vendors.id, name: "Table", type: "TABLE", position: "a0", createdById: maya.id },
      { workspaceId: workspace.id, databaseId: vendors.id, name: "Pipeline", type: "BOARD", groupBy: "p_status", position: "a1", createdById: maya.id },
    ],
  });
  await prisma.page.create({
    data: { workspaceId: workspace.id, databaseId: vendors.id, position: "a0", title: "Globex", createdById: maya.id, createdByLabel: maya.name, properties: { p_status: { type: "select", value: "o_new" }, p_signed: { type: "checkbox", value: true }, p_due: { type: "date", value: today } } },
  });

  const page = maya.page;
  const base = `/workspace/${workspace.id}`;
  const heading = (name: string) => () => expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });
  const problems: string[] = [];
  const report = (colorScheme: string, screen: string, violations: Awaited<ReturnType<typeof auditHere>>) => {
    for (const violation of violations) problems.push(`${colorScheme} ${screen}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    report(colorScheme, "pages browser", await audit(page, `${base}/pages`, () => expect(page.getByRole("main").getByText("Launch plan").first()).toBeVisible()));
    report(colorScheme, "templates", await audit(page, `${base}/pages/templates`));
    report(colorScheme, "page", await audit(page, `${base}/pages/${launch.id}`, heading("Launch plan")));
    // Share and access, from the header.
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Share and access" })).toBeVisible();
    report(colorScheme, "share dialog", await auditHere(page));
    await page.keyboard.press("Escape");
    // History, a version and its comparison with the page.
    await page.getByRole("button", { name: "History", exact: true }).click();
    const versions = page.getByRole("list", { name: "Versions" });
    await expect(versions.getByRole("button", { name: /First draft/ })).toBeVisible();
    report(colorScheme, "history", await auditHere(page));
    await versions.getByRole("button", { name: /First draft/ }).click();
    const version = page.getByRole("dialog", { name: "First draft" });
    await version.getByRole("button", { name: "Compare with current", exact: true }).click();
    await expect(version.getByRole("list", { name: "Changed blocks" })).toBeVisible();
    report(colorScheme, "version compared", await auditHere(page));
    await page.keyboard.press("Escape");
    // The meeting panel (decision lines and action items).
    await page.goto(`${base}/pages/${launch.id}`);
    await page.getByRole("button", { name: /From these notes/ }).click();
    await expect(page.getByRole("complementary", { name: "From these notes" })).toBeVisible();
    report(colorScheme, "meeting panel", await auditHere(page));
    // A database as a table, then as a board.
    // The view chosen last time is remembered, so the table is picked first.
    report(colorScheme, "database table", await audit(page, `${base}/pages/${vendors.id}`, async () => {
      await page.getByRole("tab", { name: "Table", exact: true }).click({ timeout: 15_000 });
      await expect(page.getByRole("grid", { name: "Vendors table" }).getByRole("gridcell", { name: "Globex", exact: true })).toBeVisible({ timeout: 15_000 });
    }));
    await page.getByRole("tab", { name: "Pipeline" }).click();
    await expect(page.getByRole("region", { name: /board, grouped by Status/ }).getByRole("article", { name: "Globex", exact: true })).toBeVisible();
    report(colorScheme, "database board", await auditHere(page));
    report(colorScheme, "action items", await audit(page, "/action-items", heading("My action items")));
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("team screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // Teams (H7 FRD, NFR-5): the directory, the New team dialog, and a team's
  // people, decisions and channels.
  test.setTimeout(180_000);
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  const prisma = await db();
  const team = await prisma.team.create({ data: { workspaceId: workspace.id, name: "Platform", handle: "platform", description: "Runs the platform.", createdById: maya.id, createdByLabel: maya.name } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: workspace.id, userId: maya.id, isLead: true } });
  const page = maya.page;
  const base = `/workspace/${workspace.id}/teams`;
  const problems: string[] = [];
  const report = (screen: string, violations: Awaited<ReturnType<typeof auditHere>>) => {
    for (const violation of violations) problems.push(`${screen}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    report(`${colorScheme} teams`, await audit(page, base, () => expect(page.getByRole("link", { name: "Platform", exact: true })).toBeVisible({ timeout: 15_000 })));
    await page.getByRole("button", { name: "New team" }).click();
    await expect(page.getByRole("dialog", { name: "New team" })).toBeVisible();
    report(`${colorScheme} new team`, await auditHere(page));
    await page.keyboard.press("Escape");
    report(`${colorScheme} team`, await audit(page, `${base}/platform`, () => expect(page.getByRole("table", { name: "Team members" })).toBeVisible({ timeout: 15_000 })));
    for (const tab of ["Decisions", "Channels"]) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await page.waitForTimeout(500);
      report(`${colorScheme} team ${tab}`, await auditHere(page));
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("work screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // Work FRD, NFR-5: the Tasks list and board, the task form, a task page,
  // My tasks, a decision's Delivery, projects with a project board, the cycles
  // overview and a cycle report, GitHub settings, a "Why is this here?"
  // lookup, automations and the Export ADRs dialog, light and dark.
  test.setTimeout(360_000);
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const day = 86_400_000;
  const repo = `acme-${randomUUID().slice(0, 8)}/api`;
  const pullUrl = `https://github.com/${repo}/pull/42`;
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "AXE", taskCounter: 2, cyclesEnabled: true, cycleWeeks: 2, cycleTimeZone: "UTC" } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Search", body: "How do we search tasks?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id, question: "Use Postgres for search", outcome: "Postgres full-text search.", rationale: "One database to run.",
      followUp: "- Add the search index\n- Write the migration", status: "DECIDED", decidedAt: new Date(), idempotencyKey: `a11y-${randomUUID()}`,
    },
  });
  const project = await prisma.project.create({
    data: { workspaceId: workspace.id, name: "Search launch", icon: "🔎", description: "Ship search **this cycle**.", status: "ACTIVE", leadId: maya.id, targetDate: new Date(Date.now() + 30 * day), createdById: maya.id, createdByLabel: maya.name },
  });
  await prisma.projectDecision.create({ data: { projectId: project.id, decisionId: decision.id, workspaceId: workspace.id } });
  const cycle = await prisma.cycle.create({ data: { workspaceId: workspace.id, number: 1, startsAt: new Date(Date.now() - 3 * day), endsAt: new Date(Date.now() + 11 * day), startedAt: new Date(Date.now() - 3 * day), scopeAtStart: 2 } });
  const shared = { workspaceId: workspace.id, decisionId: decision.id, projectId: project.id, cycleId: cycle.id, addedToCycleAt: new Date(Date.now() - 3 * day), createdById: maya.id, createdByLabel: maya.name };
  const task = await prisma.task.create({
    data: { ...shared, number: 1, position: "a0", title: "Add the search index", description: "Use a **GIN** index.", status: "IN_PROGRESS", priority: "HIGH", estimate: 3, assigneeId: maya.id, dueOn: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`), startedAt: new Date(Date.now() - day) },
  });
  await prisma.task.create({ data: { ...shared, number: 2, position: "a1", title: "Write the migration", status: "DONE", assigneeId: sam.id, startedAt: new Date(Date.now() - 2 * day), completedAt: new Date(Date.now() - day) } });
  await prisma.taskComment.create({ data: { workspaceId: workspace.id, taskId: task.id, authorId: sam.id, authorLabel: sam.name, body: "The index builds in a minute." } });
  await prisma.taskEvent.create({ data: { workspaceId: workspace.id, taskId: task.id, actorId: maya.id, actorLabel: maya.name, field: "status", fromValue: "TODO", toValue: "IN_PROGRESS" } });
  await prisma.gitHubLink.create({
    data: { workspaceId: workspace.id, taskId: task.id, kind: "PULL_REQUEST", origin: "MANUAL", repoFullName: repo, number: 42, url: pullUrl, title: "Index the tasks table", state: "OPEN", authorLogin: "maya-gh" },
  });

  const page = maya.page;
  const base = `/workspace/${workspace.id}`;
  const heading = (name: string) => () => expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });
  const problems: string[] = [];
  const report = (colorScheme: string, screen: string, violations: Awaited<ReturnType<typeof auditHere>>) => {
    for (const violation of violations) problems.push(`${colorScheme} ${screen}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    report(colorScheme, "tasks list", await audit(page, `${base}/tasks`, () => expect(page.getByRole("row", { name: "AXE-1: Add the search index" })).toBeVisible({ timeout: 15_000 })));
    // The task form, opened with C.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("c");
    await expect(page.getByRole("dialog", { name: "New task" })).toBeVisible();
    report(colorScheme, "task form", await auditHere(page));
    await page.keyboard.press("Escape");
    report(colorScheme, "tasks board", await audit(page, `${base}/tasks?layout=board`, () => expect(page.getByRole("region", { name: /^Tasks board, grouped by status/ }).getByRole("article", { name: "AXE-1", exact: true })).toBeVisible({ timeout: 15_000 })));
    report(colorScheme, "task page", await audit(page, `${base}/tasks/AXE-1`, heading("Add the search index")));
    report(colorScheme, "my tasks", await audit(page, "/my-tasks", heading("My tasks")));
    report(colorScheme, "decision delivery", await audit(page, `${base}/decisions/${decision.id}`, () => expect(page.getByRole("region", { name: "Delivery" })).toBeVisible({ timeout: 15_000 })));
    report(colorScheme, "projects", await audit(page, `${base}/projects`, heading("Projects")));
    // A row's dialog, from its menu.
    await chooseRowAction(page, "Search launch", "Change status");
    await expect(page.getByRole("dialog", { name: "Change status" }).getByRole("combobox", { name: "Status" })).toBeVisible();
    report(colorScheme, "project status dialog", await auditHere(page));
    await page.keyboard.press("Escape");
    report(colorScheme, "project", await audit(page, `${base}/projects/${project.id}`, heading("Search launch")));
    await page.getByRole("button", { name: /^Tasks/ }).click();
    await expect(page.getByRole("region", { name: /board, grouped by status/ })).toBeVisible();
    report(colorScheme, "project board", await auditHere(page));
    report(colorScheme, "cycles", await audit(page, `${base}/cycles`, heading("Cycles")));
    report(colorScheme, "cycle report", await audit(page, `${base}/cycles/1`, heading("Cycle 1")));
    report(colorScheme, "github settings", await audit(page, `${base}/settings/github`, heading("GitHub")));
    report(colorScheme, "why lookup", await audit(page, `/why?q=${encodeURIComponent(pullUrl)}`, () => expect(page.getByRole("article", { name: /Index the tasks table/ })).toBeVisible({ timeout: 15_000 })));
    report(colorScheme, "automations", await audit(page, `${base}/automations`, heading("Automations")));
    // Export ADRs, from the Decisions toolbar.
    report(colorScheme, "decisions", await audit(page, `${base}/decisions`, heading("Decisions")));
    await page.getByRole("button", { name: "Export ADRs" }).click();
    await expect(page.getByRole("dialog", { name: "Export ADRs" })).toBeVisible();
    report(colorScheme, "export adrs", await auditHere(page));
    await page.keyboard.press("Escape");
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a keyboard-only flow creates a task, moves it on the board and changes its status", async ({ browser }) => {
  // Work FRD, NFR-5 (WCAG 2.1.1 and 2.5.7): C opens the form and Ctrl+Enter
  // creates the task; Space picks a card up on the board, the arrow keys move
  // it and Space drops it; S on a focused row opens its status menu.
  test.setTimeout(120_000);
  const maya = await signUp(browser, "Maya");
  const workspace = await sharedWorkspace(maya);
  const prisma = await db();
  await prisma.workspace.update({ where: { id: workspace.id }, data: { taskPrefix: "KEY" } });
  const page = maya.page;
  const tasks = `/workspace/${workspace.id}/tasks`;

  await page.goto(tasks);
  await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog.getByRole("textbox", { name: "Title", exact: true })).toBeFocused();
  await page.keyboard.type("Keyboard only");
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "KEY-1 created" })).toBeVisible();

  // The board: Todo to In progress with the keyboard.
  await page.goto(`${tasks}?layout=board`);
  const board = page.getByRole("region", { name: /^Tasks board, grouped by status/ });
  const card = board.getByRole("article", { name: "KEY-1", exact: true });
  await expect(card).toBeVisible({ timeout: 15_000 });
  const announcer = page.locator("[aria-live=polite]").filter({ hasText: /KEY-1/ });
  await card.getByRole("link").focus();
  await page.keyboard.press(" ");
  await expect(announcer).toContainText("KEY-1 picked up.");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press(" ");
  await expect(announcer).toContainText("KEY-1 dropped. KEY-1, In progress");
  await expect(board.getByRole("region", { name: "In progress", exact: true }).getByRole("article", { name: "KEY-1", exact: true })).toBeVisible();

  // The list: S on the focused row, down twice to Done, Enter.
  await page.goto(tasks);
  const row = page.getByRole("row", { name: "KEY-1: Keyboard only" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.focus();
  await page.keyboard.press("s");
  await expect(page.getByRole("listbox", { name: "Status of KEY-1: In progress" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(row.getByRole("button", { name: "Status of KEY-1: Done" })).toBeVisible();
  expect((await prisma.task.findFirstOrThrow({ where: { workspaceId: workspace.id, number: 1 }, select: { status: true } })).status).toBe("DONE");
});

// Intelligence (H6 TDD, test plan; FRD NFR-5). CI runs the app with the fake
// model (AI_FAKE_MODEL=1), never Google; each test turns AI on in its own
// workspace, as a manager would, and seeds what the screens read.
async function intelligenceWorkspace(owner: Member, ...members: Member[]) {
  const workspace = await sharedWorkspace(owner, ...members);
  const prisma = await db();
  await prisma.workspace.update({ where: { id: workspace.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: owner.id, aiChangedAt: new Date() } });
  const searchThread = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: owner.id, title: "Search options", body: "How should we search?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: searchThread.id, sourceDiscussionTitle: searchThread.title,
      createdById: owner.id, createdByLabel: owner.name, ownerId: owner.id, question: "Use Postgres for search", outcome: "Postgres full-text search.",
      rationale: "One database is cheaper to run.", status: "DECIDED", decidedAt: new Date(), version: 2, idempotencyKey: `a11y-ai-${randomUUID()}`,
    },
  });
  return { workspace, decision, prisma };
}

test("intelligence screens meet WCAG 2.2 AA in light and dark", async ({ browser }) => {
  // H6 FRD, NFR-5: Intelligence settings with the disclosure dialog, AI
  // preferences, Ask with an answer, Catch me up with its brief, the draft
  // sheet, the check dialog and a record's Checks panel, light and dark.
  test.setTimeout(420_000);
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const { workspace, prisma } = await intelligenceWorkspace(maya, sam);
  // A decided decision the proposal below contradicts (the fake model's marker).
  const engineThread = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Workspace search", body: "How should workspace search work?" } });
  await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: engineThread.id, sourceDiscussionTitle: engineThread.title,
      createdById: maya.id, createdByLabel: maya.name, ownerId: maya.id, question: "Which engine should power workspace search?",
      outcome: "Run Elasticsearch for workspace search. __ai_contradicts__", rationale: "Elasticsearch ranks workspace search results well.",
      status: "DECIDED", decidedAt: new Date(), version: 2, idempotencyKey: `a11y-ai-${randomUUID()}`,
    },
  });
  // A discussion to draft from, and what changed since Maya's last visit an hour ago.
  const draftThread = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Search backend", body: "Which search backend should we use?" } });
  await prisma.comment.createMany({ data: [
    { discussionId: draftThread.id, workspaceId: workspace.id, authorId: sam.id, body: "Postgres full-text search is enough for now.", createdAt: new Date(Date.now() - 60_000) },
    { discussionId: draftThread.id, workspaceId: workspace.id, authorId: maya.id, body: "Agreed, one database to run.", createdAt: new Date(Date.now() - 30_000) },
  ] });
  const lastVisit = new Date(Date.now() - 60 * 60_000);
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: maya.id } }, data: { catchUpFrom: lastVisit, lastActiveAt: lastVisit } });
  for (const title of ["Pricing for teams", "Hiring plan", "Launch checklist"]) {
    await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: sam.id, title, body: `${title}: what do we think?` } });
  }

  const page = maya.page;
  const base = `/workspace/${workspace.id}`;
  const problems: string[] = [];
  const report = (colorScheme: string, screen: string, violations: Awaited<ReturnType<typeof auditHere>>) => {
    for (const violation of violations) problems.push(`${colorScheme} ${screen}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  // Waits for an AI result, and names the state shown instead if it fails (a limit, busy, an error).
  async function settled(ready: Locator, within: Locator = page.locator("main")) {
    const refused = within.locator("p[role=alert]");
    await expect(ready.or(refused).first()).toBeVisible({ timeout: 20_000 });
    if (await refused.count()) throw new Error(`AI refused: ${(await refused.allInnerTexts()).join(" | ")}`);
  }
  const cited = () => settled(page.getByRole("link", { name: /^Source \d+: / }).first());
  async function fillProposal(who: Page) {
    await who.goto(`${base}/discussions/${engineThread.id}`);
    await who.getByRole("button", { name: "Propose decision" }).click();
    const form = who.locator("#decision-proposal-form");
    await form.getByLabel("Decision question").fill("Should workspace search use Postgres full-text search?");
    await form.getByLabel("Proposed outcome").fill("Use Postgres full-text search for workspace search.");
    await form.getByLabel("Why", { exact: true }).fill("One database to run for workspace search.");
    await form.getByRole("button", { name: "Save proposal" }).click();
    const dialog = who.getByRole("dialog", { name: /^This may contradict / });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    return dialog;
  }

  // Sam proposes one decision linked from the check dialog, for its record's
  // Checks panel. AI requests are spread over both members and reused from
  // the cache in the second pass, so the per-person limit (6 a minute) holds.
  await (await fillProposal(sam.page)).getByRole("button", { name: "Link as conflicts with and propose", exact: true }).click();
  await expect(sam.page).toHaveURL(/\/decisions\/[a-z0-9]+$/, { timeout: 20_000 });
  const proposal = new URL(sam.page.url()).pathname;
  // The disclosure dialog is audited in a second workspace where AI is still off.
  const off = await sharedWorkspace(maya);

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // Workspace settings, Intelligence: on (with usage), then off with the disclosure dialog.
    report(colorScheme, "intelligence settings", await audit(page, `${base}/settings`, () => expect(page.getByRole("switch", { name: `Use AI in ${workspace.name}`, exact: true })).toHaveAttribute("aria-checked", "true", { timeout: 15_000 })));
    const toggle = page.getByRole("switch", { name: `Use AI in ${off.name}`, exact: true });
    report(colorScheme, "intelligence settings, off", await audit(page, `/workspace/${off.id}/settings`, () => expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 15_000 })));
    await toggle.click();
    const enable = page.getByRole("dialog", { name: `Turn on AI in ${off.name}?` });
    await expect(enable.getByText("Google's Gemini API.")).toBeVisible();
    report(colorScheme, "turn on AI dialog", await auditHere(page));
    await enable.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(enable).toHaveCount(0);
    // Settings, Appearance: the AI preferences.
    report(colorScheme, "ai preferences", await audit(page, "/settings/appearance", () => expect(page.getByRole("switch", { name: /^Show AI features/ })).toBeChecked({ timeout: 15_000 })));
    // Ask, with an answer, its sources and a decision card (the same question: cached the second time).
    report(colorScheme, "ask", await audit(page, `${base}/ask`, async () => {
      const field = page.getByRole("textbox", { name: `Ask about decisions, discussions, channels and pages in ${workspace.name}`, exact: true });
      await field.fill("What did we decide about Postgres search?");
      await field.press("Enter");
      await cited();
    }));
    // Catch me up: What changed and the brief.
    report(colorScheme, "catch me up", await audit(page, `${base}/catch-up`, async () => {
      await expect(page.getByRole("region", { name: /^What changed/ }).getByRole("link", { name: "Hiring plan", exact: true })).toBeVisible({ timeout: 15_000 });
      await cited();
    }));
    // The draft sheet, from the discussion's panel.
    await page.goto(`${base}/discussions/${draftThread.id}`);
    await page.getByRole("complementary", { name: "About this discussion" }).getByRole("button", { name: "Draft a decision", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Draft from this discussion" });
    await settled(sheet.getByText(/^Drafted with AI from /), sheet);
    await expect(sheet.getByRole("button", { name: "Use this draft", exact: true })).toBeEnabled();
    report(colorScheme, "draft sheet", await auditHere(page));
    await sheet.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    // The check dialog when proposing; Cancel saves nothing.
    const check = await fillProposal(page);
    report(colorScheme, "check dialog", await auditHere(page));
    await check.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(check).toHaveCount(0);
    // A record's Checks panel.
    report(colorScheme, "checks panel", await audit(page, proposal, () => expect(page.getByRole("region", { name: "Checks" }).getByTestId("checks-summary")).toHaveText(/Checked against \d+ decisions?/, { timeout: 15_000 })));
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a keyboard-only flow asks the workspace a question and opens a cited source", async ({ browser }) => {
  // H6 FRD, NFR-5 (WCAG 2.1.1): the question is typed and sent with Enter;
  // the answer is announced once; Shift+Tab reaches a citation named "Source n:
  // <title>" and Enter opens it.
  test.setTimeout(120_000);
  const maya = await signUp(browser, "Maya");
  const { workspace, decision } = await intelligenceWorkspace(maya);
  const page = maya.page;
  const base = `/workspace/${workspace.id}`;

  await page.goto(`${base}/ask`);
  await expect(page.getByRole("heading", { level: 1, name: "Ask" })).toBeVisible({ timeout: 15_000 });
  const field = page.getByRole("textbox", { name: `Ask about decisions, discussions, channels and pages in ${workspace.name}`, exact: true });
  await field.focus();
  await page.keyboard.type("What did we decide about Postgres search?");
  await page.keyboard.press("Enter");
  await expect(page.locator("p[role=status].sr-only", { hasText: /^Answer ready, \d+ sources?$/ })).toHaveCount(1, { timeout: 20_000 });

  // The thread sits above the field: Shift+Tab back to the answer's last citation.
  let name = "";
  for (let step = 0; step < 60 && !name.startsWith("Source "); step += 1) {
    await page.keyboard.press("Shift+Tab");
    name = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  }
  expect(name).toMatch(/^Source \d+: /);
  const href = await page.evaluate(() => document.activeElement?.getAttribute("href") ?? "");
  expect(href.startsWith(`${base}/`)).toBe(true);
  // Enter follows the citation to the source, in the same tab.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === href.split(/[?#]/)[0], { timeout: 15_000 });
  if (href.includes("/decisions/")) expect(href).toBe(`${base}/decisions/${decision.id}`);
  await expect(page.getByRole("main")).toBeVisible({ timeout: 15_000 });
});

// One of everything Enterprise shows (H7 TDD, NFR-5): a team with a grant, a
// guest with a channel, a page and a decision, admin events, tokens, an
// endpoint with a delivery, an import, a verified and a waiting domain with a
// connection, and an export. Nothing here is ever called or sent.
async function enterpriseWorkspace(olu: Member, sam: Member, gus: Member) {
  const workspace = await sharedWorkspace(olu, sam);
  const prisma = await db();
  const tag = randomUUID().replaceAll("-", "").slice(0, 12);
  const at = { workspaceId: workspace.id };
  const made = { ...at, createdById: olu.id, createdByLabel: "Olu" };
  const soon = new Date(Date.now() + 30 * 86_400_000);
  const team = await prisma.team.create({ data: { ...made, name: "Architecture", handle: "architecture", description: "Owns how the parts fit together." } });
  await prisma.teamMember.createMany({ data: [{ ...at, teamId: team.id, userId: olu.id, isLead: true }, { ...at, teamId: team.id, userId: sam.id }] });
  await prisma.capabilityGrant.create({ data: { ...at, capability: "FINALIZE_DECISION", teamId: team.id, scope: "TEAM_OWN", createdById: olu.id } });

  const channel = await prisma.conversation.create({ data: { ...made, kind: "PUBLIC_CHANNEL", name: `launch-${tag}`, memberCount: 1 } });
  await prisma.conversationMember.create({ data: { ...at, conversationId: channel.id, userId: olu.id } });
  const kit = await prisma.page.create({ data: { ...made, position: "a0", title: "Press kit", ownerId: olu.id, lastEditedAt: new Date(), lastEditedById: olu.id, lastEditedLabel: "Olu" } });
  const discussion = await prisma.discussion.create({ data: { ...at, authorId: olu.id, title: "Vendor talks", body: "Which one?" } });
  const decision = await prisma.decision.create({
    data: {
      ...made, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, ownerId: olu.id, teamId: team.id,
      question: "Which vendor?", outcome: "The small one.", rationale: "They answer the phone.", status: "DECIDED", decidedAt: new Date(), idempotencyKey: randomUUID(),
    },
  });
  await prisma.workspaceMember.create({ data: { ...at, userId: gus.id, role: "GUEST", guestExpiresAt: soon, guestInvitedById: olu.id } });
  const grant = { ...at, userId: gus.id, grantedById: olu.id };
  await prisma.guestGrant.create({ data: { ...grant, kind: "CHANNEL", conversationId: channel.id, access: "PARTICIPATE" } });
  // Sharing a channel also makes the guest a member of it.
  await prisma.conversationMember.create({ data: { ...at, conversationId: channel.id, userId: gus.id } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "PAGE", pageId: kit.id, access: "COMMENT" } });
  await prisma.guestGrant.create({ data: { ...grant, kind: "DECISION", decisionId: decision.id, access: "PARTICIPATE" } });

  await prisma.apiToken.create({ data: { ...made, id: tag, kind: "WORKSPACE", name: "Reports", scopes: ["read"], secretHash: "0".repeat(64), lastFour: "abcd", expiresAt: soon } });
  const endpoint = await prisma.webhookEndpoint.create({ data: { ...made, url: "https://hooks.example.test/commons", description: "Deploy notes", secretSealed: "v1:test" } });
  const event = await prisma.webhookEvent.create({ data: { ...at, id: `evt_${tag}${tag}`, type: "decision.finalized", payload: { data: { question: "Which vendor?" } } } });
  await prisma.webhookDelivery.create({ data: { endpointId: endpoint.id, eventId: event.id, status: "DELIVERED", attempts: 1, lastStatusCode: 200, lastDurationMs: 84, deliveredAt: new Date() } });
  await prisma.importJob.create({ data: { ...made, kind: "MARKDOWN", name: "notes.zip", status: "COMPLETED", expected: { pages: 3 }, created: { pages: 3 }, completedAt: new Date() } });
  await prisma.workspaceDomain.createMany({ data: [
    { ...at, domain: `${tag}.example`, token: `verified-${tag}`, verifiedAt: new Date(), checkUntil: soon },
    { ...at, domain: `next-${tag}.example`, token: `waiting-${tag}`, checkUntil: soon },
  ] });
  await prisma.ssoConnection.create({ data: { ...at, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:test", configuredById: olu.id } });
  await prisma.workspaceExport.create({ data: { ...at, kind: "WORKSPACE", status: "EXPIRED", requestedById: olu.id, requestedByLabel: "Olu", completedAt: new Date(), expiresAt: new Date() } });
  await prisma.auditEvent.createMany({ data: [
    { ...at, actorType: "USER", actorUserId: olu.id, actorLabel: "Olu", actorRole: "OWNER", area: "ACCESS", action: "CAPABILITY_GRANTED", targetType: "USER", targetId: sam.id, targetLabel: "Sam", details: { capability: "VIEW_AUDIT_LOG" }, ip: "203.0.113.7", device: "Chrome on Windows" },
    { ...at, actorType: "USER", actorUserId: olu.id, actorLabel: "Olu", actorRole: "OWNER", area: "INTEGRATIONS", action: "API_TOKEN_CREATED", targetType: "TOKEN", targetId: tag, targetLabel: "Reports", details: { kind: "WORKSPACE", scopes: ["read"] } },
  ] });
  return { base: `/workspace/${workspace.id}`, channel, kit, decision, endpoint };
}

test("enterprise screens meet WCAG 2.2 AA in light and dark: teams, permissions, guests, the audit log, integrations, imports, SSO, SCIM, data and their dialogs", async ({ browser }) => {
  // H7 FRD, NFR-5: every settings page Enterprise adds, its main dialog, and
  // what a guest sees.
  test.setTimeout(300_000);
  const olu = await signUp(browser, "Olu");
  const sam = await signUp(browser, "Sam");
  const gus = await signUp(browser, "Gus");
  const { base, channel, kit, decision, endpoint } = await enterpriseWorkspace(olu, sam, gus);
  const problems: string[] = [];
  const report = (colorScheme: string, label: string, violations: Awaited<ReturnType<typeof audit>>) => {
    for (const violation of violations) problems.push(`${colorScheme} ${label}: ${violation.id} (${violation.impact}) ${violation.help} at ${violation.targets.join(", ")}`);
  };
  type Screen = { path: string; heading?: string; shows?: (page: Page) => Locator; dialog?: { open: (page: Page) => Locator; name: string } };
  const settings = `${base}/settings`;
  const button = (name: string) => (page: Page) => page.getByRole("button", { name, exact: true });
  const text = (value: string) => (page: Page) => page.getByRole("main").getByText(value, { exact: true }).first();
  const screens: Screen[] = [
    { path: `${base}/teams`, heading: "Teams", shows: text("Architecture"), dialog: { open: button("New team"), name: "New team" } },
    { path: `${base}/teams/architecture`, heading: "Architecture", shows: text("Owns how the parts fit together.") },
    { path: `${settings}/teams`, heading: "Teams", shows: text("Architecture") },
    { path: `${settings}/permissions`, heading: "Permissions", shows: (page) => page.getByRole("table", { name: "Grants", exact: true }), dialog: { open: button("Change role: “Finalize decisions”"), name: "Lowest role for “Finalize decisions”" } },
    { path: `${settings}/guests`, heading: "Guests", shows: button("Actions for Gus"), dialog: { open: button("Invite a guest"), name: "Invite a guest" } },
    { path: `${settings}/audit`, heading: "Audit log", shows: (page) => page.getByRole("table", { name: "Audit log, newest first" }) },
    { path: `${settings}/api`, heading: "API", shows: text("Reports"), dialog: { open: button("New workspace token"), name: "New workspace token" } },
    { path: `${settings}/webhooks`, heading: "Webhooks", shows: (page) => page.getByRole("table", { name: "Webhook endpoints" }), dialog: { open: button("Add endpoint"), name: "Add an endpoint" } },
    { path: `${settings}/webhooks/${endpoint.id}`, heading: "Webhooks", shows: (page) => page.getByRole("button", { name: "View details: decision.finalized", exact: true }) },
    { path: `${settings}/imports`, heading: "Imports", shows: (page) => page.getByRole("table", { name: "Past imports" }), dialog: { open: button("New import"), name: "New import" } },
    { path: `${settings}/sso`, heading: "Domains and SSO", shows: (page) => page.getByRole("button", { name: /^Verify: next-/ }) },
    { path: `${settings}/scim`, heading: "SCIM", shows: button("Copy base URL"), dialog: { open: button("New token"), name: "New SCIM token" } },
    { path: `${settings}/data`, heading: "Data", shows: (page) => page.getByRole("heading", { level: 3, name: "Message retention" }) },
    { path: "/settings/api-tokens", heading: "API tokens", dialog: { open: button("New token"), name: "New token" } },
  ];
  const guestScreens: Screen[] = [
    { path: `${base}/shared`, heading: "Shared with you", shows: (page) => page.getByRole("region", { name: "Channels" }).getByRole("link").first() },
    { path: `${base}/c/${channel.id}`, shows: (page) => page.getByRole("textbox", { name: `Message #${channel.name}`, exact: true }) },
    { path: `${base}/pages/${kit.id}`, heading: "Press kit" },
    { path: `${base}/decisions/${decision.id}`, heading: "Which vendor?" },
  ];

  for (const colorScheme of ["light", "dark"] as const) {
    for (const [who, page, list] of [["owner", olu.page, screens], ["guest", gus.page, guestScreens]] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const screen of list) {
        const label = `${who} ${screen.path.replace(base, "")}`;
        report(colorScheme, label, await audit(page, screen.path, async () => {
          await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
          if (screen.heading) await expect(page.getByRole("heading", { level: 1, name: screen.heading }).first(), label).toBeVisible({ timeout: 20_000 });
          if (screen.shows) await expect(screen.shows(page), label).toBeVisible({ timeout: 15_000 });
        }));
        if (!screen.dialog) continue;
        await screen.dialog.open(page).click();
        const dialog = page.getByRole("dialog", { name: screen.dialog.name, exact: true });
        await expect(dialog, label).toBeVisible();
        report(colorScheme, `${label}, ${screen.dialog.name}`, await auditHere(page));
        await page.keyboard.press("Escape");
        await expect(dialog, label).toHaveCount(0);
      }
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a keyboard-only flow creates a team, grants it a capability and exports the audit log", async ({ browser }) => {
  // H7 FRD, NFR-5 (WCAG 2.1.1): Tab, Enter and typing only. Each page opens by
  // its address; nothing is clicked.
  test.setTimeout(180_000);
  const olu = await signUp(browser, "Olu");
  const workspace = await sharedWorkspace(olu);
  const page = olu.page;
  const base = `/workspace/${workspace.id}`;
  const press = (key: string) => page.keyboard.press(key);
  // Tabs until what has the focus is the control a screen reader calls `target`.
  const tabTo = async (target: Locator) => {
    await expect(target).toBeVisible({ timeout: 20_000 });
    for (let step = 0; step < 150; step += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await press("Tab");
    }
    throw new Error("The control was never reached with Tab.");
  };

  await page.goto(`${base}/teams`);
  await tabTo(page.getByRole("button", { name: "New team", exact: true }));
  await press("Enter");
  const creating = page.getByRole("dialog", { name: "New team", exact: true });
  await expect(creating.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await page.keyboard.type("Architecture");
  await tabTo(creating.getByRole("button", { name: "Create team", exact: true }));
  await press("Enter");
  await expect(page).toHaveURL(new RegExp(`${base}/teams/architecture$`), { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Architecture" })).toBeVisible({ timeout: 15_000 });

  await page.goto(`${base}/settings/permissions`);
  await tabTo(page.getByRole("button", { name: "Actions for “Finalize decisions”", exact: true }));
  await press("Enter");
  // The menu takes the focus; the arrows move through it.
  const adding = page.getByRole("menuitem", { name: "Add grant", exact: true });
  await expect(adding).toBeVisible();
  for (let step = 0; step < 5 && !(await adding.evaluate((element) => element === document.activeElement || element.hasAttribute("data-highlighted"))); step += 1) await press("ArrowDown");
  await press("Enter");
  const granting = page.getByRole("dialog", { name: "Grant “Finalize decisions”" });
  const team = granting.getByRole("combobox", { name: "Team", exact: true });
  await tabTo(team);
  // Typing a name picks it in a closed select.
  await page.keyboard.type("Arch");
  await expect(team).not.toHaveValue("");
  await tabTo(granting.getByRole("button", { name: "Grant permission", exact: true }));
  await press("Enter");
  await expect(granting).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("table", { name: "Grants", exact: true })).toContainText("@architecture");

  await page.goto(`${base}/settings/audit`);
  await expect(page.getByRole("table", { name: "Audit log, newest first" })).toBeVisible({ timeout: 20_000 });
  await tabTo(page.getByRole("button", { name: "Export", exact: true }));
  await press("Enter");
  await expect(page.getByRole("menuitem", { name: /^CSV/ })).toBeFocused();
  const downloading = page.waitForEvent("download");
  await press("Enter");
  expect((await downloading).suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.getByText(/^Downloading \d+ entr(y|ies)\.$/)).toBeVisible();
});
