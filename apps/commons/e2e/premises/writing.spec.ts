import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Public Premises, row A13b (FR-57 to FR-62, FR-68, FR-69): Maya writes a
// proposal that relies on a fact that is no longer true, answers the notice
// with the keyboard and proposes; Sam has the record open in another session
// and sees the next answer without a reload. Nothing Maya types is sent while
// they type it.
test.setTimeout(180_000);
test.afterEach(clearNotificationBacklog);

async function publish() {
  const prisma = await db();
  const product = `Zephyr${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const last = await prisma.premise.aggregate({ _max: { number: true } });
  const premise = await prisma.premise.create({
    data: {
      number: Math.max(last._max.number ?? 0, 700_000) + 1, status: "PUBLISHED", publishedAt: new Date(), answer: "NO_LONGER",
      statement: `${product} gets security fixes`, contentHash: randomUUID(), sourceUrl: "https://example.com/", changedOn: new Date("2026-04-30T00:00:00Z"),
      content: {
        kind: "END_OF_SUPPORT", notice: `${product} no longer gets security fixes`, why: "Nobody fixes it.", holdsWhen: null, ifYouReliedOnIt: "Move on.", instead: null,
        sourceName: "The project", match: { names: [product] }, repository: null, evidence: [{ type: "NOTICE", quote: "It has ended.", url: "https://example.com/" }],
        history: [{ on: "2026-04-30", text: "It ended.", sourceUrl: "https://example.com/" }],
      },
    },
  });
  return { product, number: premise.number };
}

test("a notice while writing, answered by keyboard; the record follows in a second session", async ({ browser }) => {
  const { product, number } = await publish();
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Runtime", body: "Which one?" } });
  // The server keeps the list for a minute; another spec may have just filled it.
  await expect.poll(async () => (await maya.page.request.get("/api/premises/match")).text(), { timeout: 100_000, intervals: [1_000, 5_000] }).toContain(product);

  const page = maya.page;
  await page.setViewportSize({ width: 360, height: 780 });
  const listed = page.waitForResponse((response) => response.url().endsWith("/api/premises/match"));
  await page.goto(`/workspace/${workspace.id}/discussions/${discussion.id}`);
  await page.getByRole("button", { name: "Propose decision" }).first().click();
  await listed;
  await page.locator("#propose-decision-question").fill("Which runtime?");

  const sentText: string[] = [];
  page.on("request", (request) => { if (`${request.url()} ${request.postData() ?? ""}`.includes(product)) sentText.push(request.url()); });
  const notice = page.getByRole("group", { name: `${product} no longer gets security fixes` });
  await page.locator("#propose-decision-outcome").pressSequentially(`We run everything on ${product}.`);
  await expect(notice).toBeVisible();
  // It never takes the cursor.
  await expect(page.locator("#propose-decision-outcome")).toBeFocused();
  expect(sentText).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // axe-core is a direct dev dependency, as in a11y.spec.ts.
  await page.addScriptTag({ path: path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => {
    // Text still fading in has too little contrast.
    await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined)));
    const { axe } = window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } };
    const result = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id} at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  });
  expect(violations).toEqual([]);

  await notice.getByRole("button", { name: "Rely on it anyway" }).focus();
  await page.keyboard.press("Enter");
  await expect(notice.getByLabel("Why is it still right to rely on this?")).toBeFocused();
  await page.keyboard.type("The customer runs it until March.");
  await page.keyboard.press("Enter");
  await expect(notice).toContainText("You: The customer runs it until March.");
  await page.getByRole("button", { name: "Save proposal" }).click();
  await expect.poll(() => prisma.decision.count({ where: { workspaceId: workspace.id } }), { timeout: 20_000 }).toBe(1);

  const decision = await prisma.decision.findFirstOrThrow({ where: { workspaceId: workspace.id }, include: { assumptions: true } });
  expect(decision.assumptions.map((reason) => [reason.state, reason.note])).toEqual([["FAILED", "The customer runs it until March."]]);

  const record = `/workspace/${workspace.id}/decisions/${decision.id}`;
  await sam.page.goto(record);
  await waitUntilLive(sam.page);
  await expect(sam.page.getByText("Maya: The customer runs it until March.")).toBeVisible();
  // Sam reads it, and cannot answer it.
  await expect(sam.page.getByRole("button", { name: "Change answer" })).toHaveCount(0);

  await page.goto(record);
  await expectLive(sam.page, async () => {
    await page.getByRole("button", { name: "Change answer" }).click();
    await page.getByRole("button", { name: "Not about this" }).click();
    await expect(page.getByText(/Hidden for this decision/)).toBeVisible();
    await expect(sam.page.getByText("Maya: The customer runs it until March.")).toHaveCount(0, { timeout: 10_000 });
  });

  // Linked by hand: Sam's list follows too.
  await expectLive(sam.page, async () => {
    await page.getByRole("button", { name: "Add one from a public premise" }).click();
    await page.getByLabel("Search public premises").fill(product);
    await page.getByRole("button", { name: `${product} gets security fixes` }).click();
    await expect(sam.page.getByRole("button", { name: `${product} gets security fixes No longer true P-${number}` })).toBeVisible({ timeout: 10_000 });
  });
});
