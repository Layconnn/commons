import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { clearNotificationBacklog, db, sharedWorkspace, signUp } from "../helpers/live";

// Export, row 12 (H4 TDD, test plan; FRD FR-74, NFR-2): a reader downloads a
// page as Markdown and a database as CSV from the page menu; a teammate
// gets a 404 for someone else's private page, whatever the format. Content
// is seeded through the page schema, the way the editor stores it.
test.setTimeout(120_000);
test.afterEach(clearNotificationBacklog);

type SchemaModule = typeof import("../../lib/pages/schema");
async function pageSchema(): Promise<SchemaModule> {
  const { createJiti } = await import("jiti");
  return createJiti(__filename).import<SchemaModule>("../../lib/pages/schema/index.ts");
}

test("export: a page as Markdown and a database as CSV from the page menu; private pages stay private", async ({ browser }) => {
  const ada = await signUp(browser, "Ada");
  const sam = await signUp(browser, "Sam");
  const workspace = await sharedWorkspace(ada, sam);
  const prisma = await db();
  const { stateFromJson } = await pageSchema();

  const content = {
    type: "doc",
    content: [
      { type: "heading", attrs: { blockId: "h1", level: 2 }, content: [{ type: "text", text: "Why Monday" }] },
      { type: "taskList", attrs: { blockId: "tl" }, content: [
        { type: "taskItem", attrs: { blockId: "t1", checked: true }, content: [{ type: "paragraph", attrs: { blockId: "t1p" }, content: [{ type: "text", text: "Book the venue" }] }] },
      ] },
    ],
  };
  const launch = await prisma.page.create({
    data: { workspaceId: workspace.id, position: "a0", title: "Launch plan", createdById: ada.id, createdByLabel: ada.name, ownerId: ada.id, docState: new Uint8Array(stateFromJson(content)) },
  });
  const vendors = await prisma.page.create({
    data: {
      workspaceId: workspace.id, kind: "DATABASE", position: "a1", title: "Vendors", createdById: ada.id, createdByLabel: ada.name, ownerId: ada.id,
      dbSchema: { properties: [{ id: "title", name: "Vendor", type: "title" }, { id: "p_signed", name: "Signed", type: "checkbox" }] },
    },
  });
  await prisma.databaseView.create({ data: { workspaceId: workspace.id, databaseId: vendors.id, name: "Table", type: "TABLE", position: "a0", createdById: ada.id } });
  await prisma.page.create({ data: { workspaceId: workspace.id, databaseId: vendors.id, position: "a0", title: "Acme, Inc.", createdById: ada.id, createdByLabel: ada.name, properties: { p_signed: { type: "checkbox", value: true } } } });
  const secret = await prisma.page.create({
    data: { workspaceId: workspace.id, position: "a2", title: "Salary notes", access: "PRIVATE", createdById: ada.id, createdByLabel: ada.name, ownerId: ada.id },
  });
  const base = `/workspace/${workspace.id}`;

  // Sam, a reader, exports Ada's page from its menu (FR-74: any reader).
  await sam.page.goto(`${base}/pages/${launch.id}`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Launch plan" })).toBeVisible({ timeout: 15_000 });
  await sam.page.getByRole("button", { name: "Page menu" }).click();
  const [markdownFile] = await Promise.all([
    sam.page.waitForEvent("download"),
    sam.page.getByRole("menuitem", { name: "Export as Markdown" }).click(),
  ]);
  expect(markdownFile.suggestedFilename()).toBe("Launch plan.md");
  const markdown = await readFile((await markdownFile.path())!, "utf8");
  expect(markdown).toMatch(/^---\ntitle: "Launch plan"\nlocation: "[^"]+"\naccess: "Workspace"\ncreated: /);
  expect(markdown).toContain("# Launch plan\n\n## Why Monday\n\n- [x] Book the venue\n");

  // The database exports as CSV from the same menu.
  await sam.page.goto(`${base}/pages/${vendors.id}`);
  await expect(sam.page.getByRole("heading", { level: 1, name: "Vendors" })).toBeVisible({ timeout: 15_000 });
  await sam.page.getByRole("button", { name: "Page menu" }).click();
  await expect(sam.page.getByRole("menuitem", { name: "Export as Markdown" })).toHaveCount(0);
  const [csvFile] = await Promise.all([
    sam.page.waitForEvent("download"),
    sam.page.getByRole("menuitem", { name: "Export as CSV" }).click(),
  ]);
  expect(csvFile.suggestedFilename()).toBe("Vendors.csv");
  expect(await readFile((await csvFile.path())!, "utf8")).toBe("Vendor,Signed\r\n\"Acme, Inc.\",true\r\n");

  // Someone else's private page answers 404 in every format (NFR-2); its creator can export it.
  for (const format of ["md", "csv"]) {
    const response = await sam.page.request.get(`/api/pages/${secret.id}/export?format=${format}`);
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain("Salary notes");
  }
  const own = await ada.page.request.get(`/api/pages/${secret.id}/export?format=md`);
  expect(own.status()).toBe(200);
  expect(await own.text()).toContain("access: \"Private\"");
});
