import path from "node:path";

import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { db, sharedWorkspace, signUp } from "./helpers/live";

// Every signed-in page passes axe's WCAG 2.2 AA rules in light and dark
// (dashboard redesign, #177). Runs against the production build like the
// smoke journey, so CI keeps the audit from regressing.
// axe-core is a direct dev dependency, linked into this package's node_modules.
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> };

async function audit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("main")).toBeVisible();
  // Landing pages keep a connection open, so network idle may never come.
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
  await page.addScriptTag({ path: axeSource });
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
    for (const path of ["/", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"]) {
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
    `${workspace}/members`, `${workspace}/settings`, "/search?q=queue", "/saved", "/settings", "/settings/account",
    "/settings/account/profile", "/settings/account/password", "/settings/account/data", "/settings/account/email", "/settings/notifications", "/settings/notifications/digest", "/settings/notifications/kinds", "/settings/notifications/workspaces", "/settings/workspaces", "/settings/security", "/settings/security/sessions", "/settings/security/two-step", "/settings/security/log", "/settings/appearance",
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
    const listViolations = await page.evaluate(async () => {
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${violation.id} (${violation.impact}) ${violation.help}`);
    });
    problems.push(...listViolations.map((violation) => `${colorScheme} graph list: ${violation}`));
  }
  expect(problems, problems.join("\n")).toEqual([]);
});
