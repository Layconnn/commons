import { readFile } from "node:fs/promises";

import { expect, test, type Download, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// ADR export, row 10 (H5 TDD, test plan; FRD F16, FR-71 to FR-75, NFR-6):
// Sam, a member, sees "Decision 1" on a record and downloads it as an ADR.
// While his record is open, Ada finalizes the decision in her own tab; Sam's
// record turns Decided without a reload and his next download says
// Accepted. Cmd-K's "D1" opens the decision. From the Decisions page Sam
// exports the zip (one file per decision and a README), the dialog works at
// phone width, and as a member he is never offered Publish to GitHub.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

// A tRPC call from the member's own tab (cookies and CSRF token), as the app makes it.
async function call<T>(page: Page, path: string, input: unknown, method: "query" | "mutation"): Promise<{ status: number; data: T | null }> {
  return page.evaluate(async ({ path, input, method }) => {
    const body = JSON.stringify({ json: input });
    const response = method === "query"
      ? await fetch(`/api/trpc/${path}?input=${encodeURIComponent(body)}`)
      : await fetch(`/api/trpc/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": sessionStorage.getItem("csrf_token") ?? "" }, body });
    const json = await response.json().catch(() => null) as { result?: { data?: { json?: unknown } } } | null;
    return { status: response.status, data: (json?.result?.data?.json ?? null) as never };
  }, { path, input, method });
}

async function downloaded(page: Page, start: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent("download"), start()]) as [Download, void];
  const path = await download.path();
  return { name: download.suggestedFilename(), bytes: await readFile(path!) };
}

const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("ADR export: decision numbers, Download as ADR after a live change, Cmd-K and the zip", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: ada.id, title: "Storage", body: "Where do we keep data?" } });
  // Inserted without a number: the database numbers it (FR-71).
  const created = await prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: ada.id, createdByLabel: "Ada", question: "Which database do we run on?", outcome: "PostgreSQL on Neon.", rationale: "One database to run.",
      idempotencyKey: `adr-${crypto.randomUUID()}`,
    },
  });
  const { number } = await prisma.decision.findUniqueOrThrow({ where: { id: created.id }, select: { number: true } });
  expect(number).toBe(1);
  const recordPath = `/workspace/${workspace.id}/decisions/${created.id}`;

  // Sam sees "Decision 1" and downloads the proposal (FR-71, FR-72).
  await sam.page.goto(recordPath);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Which database do we run on?" })).toBeVisible({ timeout: 15_000 });
  await expect(sam.page.getByText("Decision 1", { exact: true })).toBeVisible();
  await waitUntilLive(sam.page);
  const downloadAdr = () => downloaded(sam.page, async () => {
    await sam.page.getByRole("button", { name: "More actions" }).click();
    await sam.page.getByRole("menuitem", { name: "Download as ADR" }).click();
  });
  const proposal = await downloadAdr();
  expect(proposal.name).toBe("0001-which-database-do-we-run-on.md");
  expect(proposal.bytes.toString("utf8")).toContain('status: "Proposed"');

  // Ada finalizes in her tab; Sam's record follows without a reload, and the next file says Accepted.
  await ada.page.goto(recordPath);
  await expect(ada.page.getByRole("heading", { level: 1, name: "Which database do we run on?" })).toBeVisible({ timeout: 15_000 });
  const finalized = await call(ada.page, "decision.finalize", { workspaceId: workspace.id, decisionId: created.id, expectedVersion: 1 }, "mutation");
  expect(finalized.status).toBe(200);
  await expectLive(sam.page, async () => {
    await expect(sam.page.getByText("Current decision")).toBeVisible({ timeout: LIVE_WITHIN });
  });
  const accepted = await downloadAdr();
  const markdown = accepted.bytes.toString("utf8");
  expect(markdown).toContain('status: "Accepted"');
  expect(markdown).toContain("# 1. Which database do we run on?");
  expect(markdown).toContain("PostgreSQL on Neon.");

  // Cmd-K: "D1" opens decision 1 (FR-71).
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Decisions" })).toBeVisible({ timeout: 15_000 });
  const palette = sam.page.getByRole("dialog", { name: "Command palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await sam.page.keyboard.press("Control+k");
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await palette.getByRole("combobox", { name: "Type a command or search" }).fill("D1");
  await palette.getByRole("option", { name: /^Open decision 1/ }).click();
  await expect(sam.page).toHaveURL(new RegExp(`${recordPath}$`), { timeout: 15_000 });
  await expect(sam.page.getByText("Decision 1", { exact: true })).toBeVisible();

  // Export ADRs: the zip holds the file and the README (FR-73); members are not offered publishing.
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await sam.page.getByRole("button", { name: "Export ADRs" }).click();
  const dialog = sam.page.getByRole("dialog", { name: "Export ADRs" });
  await expect(dialog.getByRole("checkbox", { name: "Decided" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Proposed" })).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "Publish to GitHub" })).toHaveCount(0);
  const zip = await downloaded(sam.page, () => dialog.getByRole("link", { name: "Download zip" }).click());
  expect(zip.name).toBe("adr.zip");
  const files = unzipSync(new Uint8Array(zip.bytes));
  expect(Object.keys(files).sort()).toEqual(["adr/0001-which-database-do-we-run-on.md", "adr/README.md"]);
  expect(strFromU8(files["adr/README.md"]!)).toContain("| [0001](./0001-which-database-do-we-run-on.md) | Which database do we run on? | Accepted |");

  // The dialog at phone width: every choice reachable, no sideways scroll (NFR-6).
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(`/workspace/${workspace.id}/decisions`);
  await sam.page.getByRole("button", { name: "Export ADRs" }).click();
  const phoneDialog = sam.page.getByRole("dialog", { name: "Export ADRs" });
  await expect(phoneDialog.getByRole("link", { name: "Download zip" })).toBeVisible();
  await phoneDialog.getByRole("checkbox", { name: "Incident" }).check();
  await expect(phoneDialog.getByRole("link", { name: "Download zip" })).toHaveAttribute("href", /types=INCIDENT/);
  expect(await noPageScroll(sam.page)).toBe(true);
});
