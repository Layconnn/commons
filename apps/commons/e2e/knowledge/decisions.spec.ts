import { expect, test, type Page } from "@playwright/test";

import { clearNotificationBacklog, db, expectLive, sharedWorkspace, signUp, waitUntilLive } from "../helpers/live";

// Decisions in pages, row 5 (H4 TDD, test plan; FRD F7, F8, FR-28 to FR-33,
// FR-72, NFR-2): Maya writes decisions into pages and proposes one from a
// page; Sam keeps the decision record open and its "Pages" follow every
// change without a reload, while Maya's private page never reaches him.
// Content changes go through the real document store (pageDoc.push), the
// real derive and the real live notices, as the editor sends them. The
// embed card inside the editor follows when the page view and editor (rows 2
// and 3) are on dev; its live behaviour is covered by the component tests.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

const LIVE_WITHIN = 5_000;
const PHONE = { width: 390, height: 844 };

type Lib = {
  Y: typeof import("yjs");
  schema: typeof import("../../lib/pages/schema");
  base64: typeof import("../../lib/pages/base64");
};
let lib: Lib | undefined;
// The shared editor schema and Yjs, loaded the way the seed helpers load Prisma.
async function pages(): Promise<Lib> {
  if (!lib) {
    const { createJiti } = await import("jiti");
    const jiti = createJiti(__filename);
    lib = {
      Y: await jiti.import<typeof import("yjs")>("yjs"),
      schema: await jiti.import<typeof import("../../lib/pages/schema")>("../../lib/pages/schema/index.ts"),
      base64: await jiti.import<typeof import("../../lib/pages/base64")>("../../lib/pages/base64.ts"),
    };
  }
  return lib;
}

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

// What the editor does: open the page's document, add blocks at the end, push the change.
async function appendBlocks(page: Page, pageId: string, blocks: object[]) {
  const { Y, schema, base64 } = await pages();
  const session = await call<{ state: string }>(page, "pageDoc.session", { pageId }, "query");
  expect(session.status).toBe(200);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, base64.fromBase64(session.data!.state));
  const before = Y.encodeStateVector(doc);
  const fragment = schema.pageFragment(doc);
  doc.transact(() => fragment.insert(fragment.length, blocks.map((block) => schema.jsonToYXml(block as never))));
  const update = base64.toBase64(Y.encodeStateAsUpdate(doc, before));
  const pushed = await call(page, "pageDoc.push", { pageId, update, nonce: `e2e-${crypto.randomUUID()}`, relay: false }, "mutation");
  expect(pushed.status).toBe(200);
}

async function blockTypes(page: Page, pageId: string) {
  const { Y, schema, base64 } = await pages();
  const session = await call<{ state: string }>(page, "pageDoc.session", { pageId }, "query");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, base64.fromBase64(session.data!.state));
  return (schema.docToJson(doc).content ?? []).map((node) => ({ type: node.type, decisionId: (node.attrs?.decisionId as string | undefined) ?? null }));
}

// The record's "Pages" section ("Pages · 2"), not the sidebar.
const pagesPanel = (page: Page) => page.getByRole("main").getByRole("region", { name: /^Pages( · \d+)?$/ });

test("a decision's Pages follow pages that mention it, live, and a private page stays private", async ({ browser }) => {
  const maya = await signUp(browser, "Maya");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(maya, sam);
  const prisma = await db();
  const { schema } = await pages();
  const seed = (title: string, access: "WORKSPACE" | "PRIVATE", content: object[] = []) => prisma.page.create({ data: {
    workspaceId: workspace.id, position: `a${Math.random().toString(36).slice(2, 8)}`, title, access, createdById: maya.id, createdByLabel: "Maya", ownerId: maya.id,
    ...(content.length ? { docState: schema.stateFromJson({ type: "doc", content } as never) as Uint8Array<ArrayBuffer> } : {}),
  } });
  const launch = await seed("Launch plan", "WORKSPACE", [{ type: "paragraph", attrs: { blockId: "p1" }, content: [{ type: "text", text: "We ship on Friday" }] }]);
  const sync = await seed("Weekly sync", "WORKSPACE");
  const salary = await seed("Salary bands", "PRIVATE");
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: maya.id, title: "Hiring", body: "Do we need a designer?" } });

  await maya.page.goto(`/workspace/${workspace.id}`);
  const hire = await call<{ id: string }>(maya.page, "decision.create", { workspaceId: workspace.id, sourceDiscussionId: discussion.id, question: "Hire a designer?", idempotencyKey: crypto.randomUUID() }, "mutation");
  expect(hire.status).toBe(200);
  const record = `/workspace/${workspace.id}/decisions/${hire.data!.id}`;

  // Sam watches the record at phone width; no page mentions the decision yet.
  await sam.page.setViewportSize(PHONE);
  await sam.page.goto(record);
  await expect(sam.page.getByRole("heading", { name: "Hire a designer?" })).toBeVisible();
  await waitUntilLive(sam.page);
  await expect(pagesPanel(sam.page)).toHaveCount(0);
  await maya.page.goto(record);
  await waitUntilLive(maya.page);

  // Maya embeds it in her private page, then mentions it in a workspace page (FR-29, FR-33).
  await appendBlocks(maya.page, salary.id, [{ type: "decisionEmbed", attrs: { blockId: "s1", decisionId: hire.data!.id } }]);
  await appendBlocks(maya.page, sync.id, [{ type: "paragraph", attrs: { blockId: "w1" }, content: [{ type: "text", text: "Waiting on " }, { type: "decisionChip", attrs: { decisionId: hire.data!.id } }] }]);

  // Derive runs after each push (within 5 seconds, FR-33); a direct fetch leaves the page's own data alone.
  await expect.poll(async () => (await call<{ mentionedIn: unknown[] }>(sam.page, "pageLink.forDecision", { workspaceId: workspace.id, decisionId: hire.data!.id }, "query")).data?.mentionedIn.length, { timeout: LIVE_WITHIN }).toBe(1);
  await expectLive(sam.page, async () => {
    const panel = pagesPanel(sam.page);
    await expect(panel).toBeVisible({ timeout: LIVE_WITHIN });
    const mentioned = panel.getByRole("table", { name: "Pages mentioning this decision" });
    await expect(mentioned.getByRole("link", { name: "Weekly sync", exact: true })).toHaveAttribute("href", `/workspace/${workspace.id}/pages/${sync.id}#b-w1`);
    await expect(mentioned).toContainText("Waiting on");
  });
  // The private page is Maya's alone (FR-33, NFR-2): her record lists it, Sam's never does.
  await expectLive(maya.page, async () => {
    await expect(pagesPanel(maya.page).getByRole("link", { name: "Salary bands", exact: true })).toBeVisible({ timeout: LIVE_WITHIN });
  });
  await expect(pagesPanel(sam.page).getByText("Salary bands")).toHaveCount(0);
  // Nor can he open its document or its channel's session.
  expect((await call(sam.page, "pageDoc.session", { pageId: salary.id }, "query")).status).toBe(404);
  expect((await call(sam.page, "pageLink.backlinks", { pageId: salary.id }, "query")).status).toBe(404);
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  // Maya proposes from the Launch plan's first block (FR-30): the server embeds the decision right after it.
  const ship = await call<{ id: string }>(maya.page, "decision.create", {
    workspaceId: workspace.id, question: "Do we ship on Friday?", idempotencyKey: crypto.randomUUID(),
    sourcePageId: launch.id, sourcePageBlockId: "p1", sourceQuote: "We ship on Friday",
  }, "mutation");
  expect(ship.status).toBe(200);
  expect(await blockTypes(maya.page, launch.id)).toEqual([{ type: "paragraph", decisionId: null }, { type: "decisionEmbed", decisionId: ship.data!.id }]);
  const decisionsFrom = await call<{ decision: { id: string }; sourced: boolean }[]>(sam.page, "pageLink.decisionsFrom", { pageId: launch.id }, "query");
  expect(decisionsFrom.data!.map((item) => [item.decision.id, item.sourced])).toEqual([[ship.data!.id, true]]);

  // Its record shows where it came from, for every reader of the page.
  await sam.page.goto(`/workspace/${workspace.id}/decisions/${ship.data!.id}`);
  const from = pagesPanel(sam.page);
  await expect(from.getByRole("link", { name: "Launch plan", exact: true })).toHaveAttribute("href", `/workspace/${workspace.id}/pages/${launch.id}#b-p1`);
  expect(await sam.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await maya.context.close();
  await sam.context.close();
});
