import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { chooseRowAction } from "../helpers/rowActions";
import { motionSettled } from "../helpers/motion";

// Webhooks, row 7 (H7 TDD, test plan; FRD F7, FR-41, FR-46 to FR-48, FR-76,
// NFR-5, NFR-6): Ada adds an endpoint and sees its secret once while Sam, an
// admin, has the list open on a phone; Ada finalizes a decision and its
// delivery appears in Sam's open log; turning the endpoint off reaches him
// too. Nothing leaves the machine: the endpoint is saved with a
// documentation address (203.0.113.0/24, never a real host) and moved to a
// local one before anything is sent, which the server refuses to call.
// Signing, retries and a real receiver are covered by
// webhooks.integration.test.mjs.
test.setTimeout(150_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const axeSource = path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js");
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function problemsIn(page: Page, where: string): Promise<string[]> {
  await page.addScriptTag({ path: axeSource });
  const problems: string[] = [];
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // The theme follows the system in a listener: measure once it is applied and painted, never halfway.
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    await motionSettled(page);
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    problems.push(...await page.evaluate(async (label) => {
      type Violation = { id: string; help: string; nodes: { target: string[] }[] };
      const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } })
        .axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return result.violations.map((violation) => `${label}: ${violation.id} ${violation.help} at ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
    }, `${where} ${colorScheme}`));
  }
  return problems;
}

test("webhooks: a new endpoint, a finalized decision's delivery and turning it off appear live in another admin's tab", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  await prisma.workspaceMember.updateMany({ where: { workspaceId: workspace.id, userId: sam.id }, data: { role: "ADMIN" } });
  const base = `/workspace/${workspace.id}`;

  await sam.page.setViewportSize({ width: 390, height: 844 });
  await sam.page.goto(`${base}/settings/webhooks`);
  await expect(sam.page.getByText("No endpoints yet.", { exact: false })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);

  // Ada adds an endpoint; an internal address is refused first (FR-46).
  await ada.page.goto(`${base}/settings/webhooks`);
  await ada.page.getByRole("button", { name: "Add endpoint", exact: true }).click({ timeout: 15_000 });
  const form = ada.page.getByRole("dialog", { name: "Add an endpoint" });
  const address = form.getByRole("textbox", { name: "Address", exact: true });
  await address.fill("https://127.0.0.1/hook");
  await form.getByRole("button", { name: "Add endpoint", exact: true }).click();
  await expect(form.locator("p[role=alert]")).toHaveText("This address can't receive webhooks.");
  await address.fill("https://203.0.113.10/hook");
  await form.getByRole("textbox", { name: /Description/ }).fill("Deploy bot");
  await form.getByRole("radio", { name: "Choose events" }).check();
  await form.getByRole("checkbox", { name: /^decision\.finalized/ }).check();
  const problems = await problemsIn(ada.page, "endpoint form");
  await form.getByRole("button", { name: "Add endpoint", exact: true }).click();
  const reveal = ada.page.getByRole("dialog", { name: "Endpoint added" });
  await expect(reveal.getByRole("textbox", { name: "Signing secret", exact: true })).toHaveValue(/^whsec_[A-Za-z0-9_-]{43}$/);
  problems.push(...await problemsIn(ada.page, "secret"));
  await reveal.getByRole("button", { name: "Done", exact: true }).click();
  await expect(reveal).toHaveCount(0);

  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("link", { name: "Deploy bot", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(await noSideScroll(sam.page)).toBe(true);
  await prisma.webhookEndpoint.updateMany({ where: { workspaceId: workspace.id }, data: { url: "https://127.0.0.1:9443/hook" } });

  await sam.page.getByRole("link", { name: "Deploy bot", exact: true }).click();
  await expect(sam.page.getByText("Nothing sent yet.", { exact: false })).toBeVisible({ timeout: 15_000 });
  await waitUntilLive(sam.page);

  // Ada finalizes a decision: its delivery and answer appear in Sam's log.
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: ada.id, title: "Which queue?", body: "?" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: ada.id, createdByLabel: "Ada", question: "Adopt a queue", outcome: "Use the outbox table.", rationale: "One database to run.", idempotencyKey: `wh-${randomUUID()}`,
    },
  });
  await ada.page.goto(`${base}/decisions/${decision.id}`);
  await ada.page.getByRole("button", { name: "Finalize decision" }).click({ timeout: 15_000 });
  await ada.page.getByRole("button", { name: "Confirm finalization" }).click();
  const entry = sam.page.getByRole("button", { name: "Actions for decision.finalized", exact: true });
  await expectLive(sam.page, async () => {
    await expect(entry).toBeVisible({ timeout: LIVE_WITHIN });
    await expect(sam.page.getByText("Retrying", { exact: true }).filter({ visible: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });

  // The details: names, never the text of the decision.
  await chooseRowAction(sam.page, "decision.finalized", "View details");
  const details = sam.page.getByRole("dialog", { name: "decision.finalized" });
  const body = details.getByRole("region", { name: "Request body" });
  await expect(body).toContainText("Adopt a queue");
  await expect(body).not.toContainText("outbox table");
  expect(await noSideScroll(sam.page)).toBe(true);
  problems.push(...await problemsIn(sam.page, "delivery"));
  await details.getByRole("button", { name: "Close", exact: true }).click();
  for (const width of [390, 820, 1440]) {
    await sam.page.setViewportSize({ width, height: 900 });
    // From the top: scrolled, the sticky top bar covers part of a row of links, which axe counts as small targets.
    await sam.page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect.poll(() => sam.page.evaluate(() => window.scrollY)).toBe(0);
    expect(await noSideScroll(sam.page), `no sideways scroll at ${width}`).toBe(true);
    problems.push(...await problemsIn(sam.page, `endpoint at ${width}`));
  }

  // Ada turns it off: Sam's open page says so.
  await ada.page.goto(`${base}/settings/webhooks`);
  await ada.page.getByRole("link", { name: "Deploy bot", exact: true }).click({ timeout: 15_000 });
  await ada.page.getByRole("button", { name: "Turn off", exact: true }).click({ timeout: 15_000 });
  await ada.page.getByRole("dialog").getByRole("button", { name: "Turn off", exact: true }).click();
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByRole("button", { name: "Turn on", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  expect(problems, problems.join("\n")).toEqual([]);
});
