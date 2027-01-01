import { randomUUID } from "node:crypto";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";
import { motionSettled } from "../helpers/motion";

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

// axe-core is a direct dev dependency, as in a11y.spec.ts.
async function axe(page: Page) {
  await page.addScriptTag({ path: path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js") });
  await motionSettled(page);
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } };
    const result = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((violation) => `${violation.id} at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  });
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
  expect(await axe(page)).toEqual([]);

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

  // And unlinked again: the reason stays, without its fact.
  // Its controls open when the reason is selected on the bridge.
  await page.getByRole("button", { name: `${product} gets security fixes No longer true P-${number}` }).click();
  await expectLive(sam.page, async () => {
    await page.getByRole("button", { name: `Unlink P-${number}` }).click();
    await expect(sam.page.getByRole("button", { name: new RegExp(`P-${number}$`) })).toHaveCount(0, { timeout: 10_000 });
  });
});

// Row A12a (NFR-9): what the first release adds to a saved decision, for the
// person who can answer and for a reader, on a phone and a laptop, in both themes.
test("a record with a notice and a linked reason, its search and its Finalize dialog pass the accessibility checks", async ({ browser }) => {
  const [open, linked] = [await publish(), await publish()];
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Runtime", body: "Which one?" } });
  const facts = await prisma.premise.findMany({ where: { number: { in: [open.number, linked.number] } }, select: { id: true, number: true, statement: true } });
  const idOf = (number: number) => facts.find((fact) => fact.number === number)!.id;
  const decision = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title, createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id,
      question: "Which runtime?", outcome: `We run everything on ${open.product}.`, rationale: "It is what we know.", status: "PROPOSED", idempotencyKey: randomUUID(),
      assumptions: { create: { position: 0, text: "The runtime still gets fixes", state: "FAILED", note: "It ended.", checkedAt: new Date(), acknowledgedAt: new Date(), premiseId: idOf(linked.number) } },
    },
  });
  await prisma.decisionPremiseNotice.create({ data: { workspaceId: workspace.id, decisionId: decision.id, premiseId: idOf(open.number), field: "outcome", matched: open.product } });

  const problems: string[] = [];
  const check = async (page: Page, label: string) => {
    for (const problem of await axe(page)) problems.push(`${label}: ${problem}`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) problems.push(`${label}: scrolls sideways`);
  };
  for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      for (const { page, name } of [maya, sam]) {
        const label = `${name} ${width} ${colorScheme}`;
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.goto(`/workspace/${workspace.id}/decisions/${decision.id}`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
        await expect(page.getByRole("group", { name: `${open.product} no longer gets security fixes` }), label).toBeVisible({ timeout: 20_000 });
        await page.getByRole("button", { name: `The runtime still gets fixes No longer true P-${linked.number}` }).click();
        await expect(page.getByRole("link", { name: `Read P-${linked.number}`, exact: true }), label).toBeVisible();
        await check(page, label);
      }

      const page = maya.page;
      const label = `${width} ${colorScheme}`;
      await page.getByRole("button", { name: "Add one from a public premise" }).click();
      const search = page.getByRole("group", { name: "Link a public premise" });
      await page.getByLabel("Search public premises").fill(open.product);
      await expect(search.getByRole("button", { name: `${open.product} gets security fixes` }), label).toBeVisible();
      await check(page, `${label}, the search`);
      await search.getByRole("button", { name: "Close", exact: true }).click();

      await page.getByRole("button", { name: "Finalize decision", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Finalize this decision?" });
      await expect(dialog.getByText("This decision relies on a fact that is no longer true"), label).toBeVisible();
      await check(page, `${label}, Finalize`);
      await page.keyboard.press("Escape");
      await expect(dialog, label).toHaveCount(0);
    }
  }
  expect(problems, problems.join("\n")).toEqual([]);
});
