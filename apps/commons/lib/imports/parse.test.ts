import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { chooseColumns, columnCells, inferType, parseCsv, parseDay, parseNumber } from "./csv";
import { itemLink, rewriteLinks, splitLong, titleAndBody } from "./markdown-text";
import { keyOf, stripNotionId } from "./paths";
import { databaseProblem, jsonBytes, planDatabase, planFiles, planTasks } from "./plan";
import { readUpload } from "./read-upload";
import { decisionNumberFromText, guessTaskMapping, statusFromText } from "./task-fields";
import { parseFiles } from "./tree";

const file = (name: string, content: string | Uint8Array) => {
  const bytes = typeof content === "string" ? strToU8(content) : content;
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
};
const upload = (files: Record<string, string>, others: string[] = []) => ({ name: "test.zip", files: Object.entries(files).map(([path, text]) => ({ path, text })), others });
const ID = (digit: string) => digit.repeat(32);

describe("reading an upload (FR-49)", () => {
  it("opens zips inside zips, reads only text and names the rest", async () => {
    const inner = zipSync({ "Plan.md": strToU8("# Plan"), "img/map.png": new Uint8Array([1, 2]), "__MACOSX/Plan.md": strToU8("junk") });
    const read = await readUpload([file("export.zip", zipSync({ "Part-1.zip": inner, ".hidden.md": strToU8("no") }))]);
    expect(read.files.map((entry) => entry.path)).toEqual(["Plan.md"]);
    expect(read.others).toEqual(["img/map.png"]);
  });
  it("refuses what it can't read, and names the limit", async () => {
    await expect(readUpload([])).rejects.toThrow("Choose a file to import.");
    await expect(readUpload([file("bad.zip", "not a zip")])).rejects.toThrow("This zip can't be opened.");
    await expect(readUpload([{ ...file("big.md", "x"), size: 51 * 1024 * 1024 }])).rejects.toThrow("An import takes up to 50 MB.");
  });
});

describe("Markdown to pages (FR-50)", () => {
  it("takes the title from front matter, then the first heading, then the file", () => {
    expect(titleAndBody("---\ntitle: \"The plan\"\n---\n# Other\ntext", "a.md")).toEqual({ title: "The plan", body: "# Other\ntext" });
    expect(titleAndBody("# A **bold** plan\n\ntext", "a.md")).toEqual({ title: "A bold plan", body: "text" });
    expect(titleAndBody("```\n# not a heading\n```", "notes/My file.md").title).toBe("My file");
    expect(titleAndBody("---\n\ntext", "divider.md").title).toBe("divider");
  });

  it("links files, names images, and keeps the words of other links", () => {
    const result = rewriteLinks("[Plan](Plan%20A.md#goals) ![m](img/map.png) [lost](gone.md) `[code](gone.md)` [web](https://a.test/x) [bad](javascript:alert(1))",
      (href) => (href === "Plan A.md" ? { kind: "item", key: "Plan A.md" } : { kind: "missing" }));
    expect(result.markdown).toBe(`[Plan](${itemLink("Plan A.md")}) Image not imported: map.png lost \`[code](gone.md)\` [web](https://a.test/x) bad`);
    expect(result).toMatchObject({ images: 1, missing: 2 });
  });

  it("turns folders into parents, and a folder beside its file into that page", () => {
    const parsed = parseFiles(upload({ "Notes/Plan.md": "# Plan\n[to](Plan/Step.md)", "Notes/Plan/Step.md": "step", "Top.md": "top" }), "MARKDOWN");
    expect(parsed.pages.map(({ key, parentKey, title }) => [key, parentKey, title])).toEqual([
      ["Notes/", undefined, "Notes"], ["Top.md", undefined, "Top"], ["Notes/Plan.md", "Notes/", "Plan"], ["Notes/Plan/Step.md", "Notes/Plan.md", "Step"],
    ]);
    expect(parsed.pages[2]!.markdown).toBe(`[to](${itemLink("Notes/Plan/Step.md")})`);
  });

  it("splits a long text at blank lines", () => {
    const parts = splitLong(Array.from({ length: 30 }, (_, index) => `Paragraph ${index}`).join("\n\n"), 100);
    expect(parts.every((part) => part.length <= 100)).toBe(true);
    expect(parts.join("\n\n")).toContain("Paragraph 29");
    expect(parts.length).toBeGreaterThan(3);
  });
});

describe("Notion exports (FR-52)", () => {
  const files = {
    [`Export/Home ${ID("a")}.md`]: `# Home\n\n[Tasks](Home%20${ID("a")}/Tasks%20${ID("b")}.csv)\n\n![](Home/pic.png)`,
    [`Export/Home ${ID("a")}/Tasks ${ID("b")}.csv`]: "Name,Status\nShip it,Done\n",
    [`Export/Home ${ID("a")}/Tasks ${ID("b")}_all.csv`]: "Name,Status\nShip it,Done\nTest it,Done\nPlan it,Todo\nRest,Todo\n",
    [`Export/Home ${ID("a")}/Tasks ${ID("b")}/Ship it ${ID("c")}.md`]: `# Ship it\n\nStatus: Done\n\nThe steps. [Home](../../Home%20${ID("a")}.md)`,
  };
  it("keeps the tree, strips ids, and joins rows with their pages", () => {
    const parsed = parseFiles(upload(files, [`Export/Home ${ID("a")}/pic.png`]), "NOTION");
    expect(parsed.pages.map((page) => page.title)).toEqual(["Home"]);
    const home = `Home ${ID("a")}.md`;
    const [database] = parsed.databases;
    expect(database).toMatchObject({ title: "Tasks", parentKey: home, columns: [{ name: "Status", type: "select", include: true }] });
    expect(database!.rows.map((row) => row.title)).toEqual(["Ship it", "Test it", "Plan it", "Rest"]);
    expect(database!.rows[0]!.markdown).toBe(`The steps. [Home](${itemLink(home)})`);
    expect(parsed.pages[0]!.markdown).toContain(itemLink(database!.key));
    expect(parsed.pages[0]!.markdown).toContain("Image not imported: pic.png");
    expect(parsed.warnings).toContain("1 image won’t be imported. Each is named where it was.");
  });
  it("strips only Notion's ids", () => {
    expect(stripNotionId(`Plan ${ID("f")}`)).toBe("Plan");
    expect(stripNotionId("Plan 2027")).toBe("Plan 2027");
  });
});

describe("CSV (FR-51)", () => {
  it("reads quotes, line breaks and short rows", () => {
    const table = parseCsv("Name,Note\n\"A, B\",\"two\nlines \"\"q\"\"\"\nShort\n");
    expect(table.rowCount).toBe(2);
    expect(table.columns.map((column) => column.values)).toEqual([["A, B", "Short"], ["two\nlines \"q\"", ""]]);
  });
  it("refuses more than 50 columns or 20,000 rows, and says so", () => {
    expect(() => parseCsv(Array.from({ length: 51 }, (_, index) => `c${index}`).join(","))).toThrow("An import takes up to 50.");
    expect(() => parseCsv(`a\n${"x\n".repeat(20_001)}`)).toThrow("An import takes up to 20,000.");
  });
  it("infers types, and doesn't guess when it can't tell", () => {
    expect(inferType(["1", "2,000", "-3.5"])).toBe("number");
    expect(inferType(["007", "008"])).toBe("text");
    expect(inferType(["2027-01-02", "3 Jan 2027", ""])).toBe("date");
    expect(inferType(["yes", "No"])).toBe("checkbox");
    expect(inferType(["Red", "red", "Blue", "Blue"])).toBe("select");
    expect(inferType(["Ada", "Bola", "Chidi"])).toBe("text");
    expect(parseNumber("1,2")).toBeNull();
    expect(parseDay("2027-02-30")).toBeNull();
    expect(columnCells(["1", "x", ""], "number")).toMatchObject({ cells: [1, null, null], lost: 1 });
  });
  it("plans a database, leaving out columns past the limit", () => {
    const table = parseCsv("Name,Points,Skip\nA,1,x\nB,2,y");
    const choices = chooseColumns(table).map((choice) => (choice.name === "Skip" ? { ...choice, include: false } : choice));
    const plan = planDatabase("list.csv", table, choices, 0);
    expect(plan.expected).toEqual({ pages: 0, databases: 1, rows: 2, tasks: 0 });
    expect(plan.batches[0]![0]).toMatchObject({ type: "database", title: "list", properties: [{ key: "c2", name: "Points", type: "number" }] });
    expect(plan.batches[0]![1]).toMatchObject({ type: "row", title: "A", cells: { c2: 1 } });
    expect(plan.warnings).toEqual(["1 column won’t be imported."]);
    expect(databaseProblem(Array.from({ length: 40 }, () => ({ name: "x", type: "text", include: true })), 0)).toMatch(/29 properties/);
  });
  it("maps columns to task fields", () => {
    const table = parseCsv("Task,State,Due date,Decision\nShip,doing,2027-02-01,D-12\n,odd,soon,");
    const mapping = guessTaskMapping(table);
    expect(mapping).toMatchObject({ title: 0, status: 1, due: 2, decision: 3, assignee: null });
    const plan = planTasks("t.csv", table, mapping);
    expect(plan.batches[0]![0]).toEqual({ type: "task", sourceKey: "row:1", title: "Ship", status: "doing", due: "2027-02-01", decisionNumber: 12 });
    expect(plan.batches[0]![1]).toMatchObject({ title: "Untitled" });
    expect(plan.warnings).toHaveLength(3);
    expect(statusFromText("In progress")).toBe("IN_PROGRESS");
    expect(statusFromText("odd")).toBeNull();
    expect(decisionNumberFromText("Decision 7")).toBe(7);
  });
});

describe("batches (FR-53)", () => {
  it("holds up to 50 items and 900 KB, in the same order every time", () => {
    const files = Object.fromEntries(Array.from({ length: 120 }, (_, index) => [`n${index}.md`, `${"word ".repeat(index < 10 ? 36_000 : 5)}${index}`]));
    const plan = planFiles("MARKDOWN", "n.zip", parseFiles(upload(files), "MARKDOWN"));
    expect(plan.expected.pages).toBe(120);
    expect(plan.batches.every((batch) => batch.length <= 50 && jsonBytes(batch) <= 900 * 1024)).toBe(true);
    expect(plan.batches.length).toBeGreaterThan(3);
    expect(planFiles("MARKDOWN", "n.zip", parseFiles(upload(files), "MARKDOWN"))).toEqual(plan);
  });
  it("shortens long paths without mixing them up", () => {
    const long = `${"a/".repeat(150)}x.md`;
    expect(keyOf(long).length).toBeLessThanOrEqual(200);
    expect(keyOf(long)).not.toBe(keyOf(`${"a/".repeat(150)}y.md`));
  });
});
