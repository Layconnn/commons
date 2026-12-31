import { BUILT_IN_TEMPLATES } from "@repo/validators/page-template";
import { describe, expect, it } from "vitest";

import { extractReferences, extractTasks } from "../derive";
import { parsePageJson, stateFromJson, withFreshBlockIds, type PageJson } from "../schema";
import {
  BUILT_IN_TEMPLATE_LIST,
  builtInTemplate,
  CHIP_TEMPLATES,
  fillContent,
  fillText,
  fillTitle,
  isEmptyContent,
  ME_MENTION_ID,
  templateDate,
} from ".";

// Templates (knowledge TDD, test plan; FRD FR-23, FR-24, FR-26, FR-64): every
// built-in fits the page schema once filled, the Proposal and Meeting notes
// templates hold what the FRD asks for, dates are the member's local day,
// and placeholders and mentions are filled for them.

const ada = { date: "31 Dec 2026", me: "Ada Lovelace", userId: "cada0000000000000000000001" };

const blocks = (json: PageJson) => json.content ?? [];
const textOf = (node: PageJson): string => (node.text ?? "") + (node.content ?? []).map(textOf).join("");
const walk = (node: PageJson, visit: (node: PageJson) => void) => { visit(node); for (const child of node.content ?? []) walk(child, visit); };

describe("built-in templates", () => {
  it("offers the six FR-23 templates in order, each with a name, description and icon", () => {
    expect(BUILT_IN_TEMPLATE_LIST.map((template) => template.key)).toEqual([...BUILT_IN_TEMPLATES]);
    expect(BUILT_IN_TEMPLATE_LIST.map((template) => template.name)).toEqual(["Proposal", "Meeting notes", "Project spec", "Retrospective", "One-on-one", "Weekly update"]);
    for (const template of BUILT_IN_TEMPLATE_LIST) {
      expect(template.description.length).toBeGreaterThan(10);
      expect(template.description.length).toBeLessThanOrEqual(200);
      expect(template.icon).toBeTruthy();
    }
    expect(builtInTemplate("proposal")?.name).toBe("Proposal");
    expect(builtInTemplate("nope")).toBeNull();
    expect(CHIP_TEMPLATES).toEqual(["proposal", "meeting-notes", "project-spec"]);
  });

  it("fits the page schema once filled, with a fresh block id on every block, and stores as a Yjs state", () => {
    for (const template of BUILT_IN_TEMPLATE_LIST) {
      const json = withFreshBlockIds(fillContent(template.content(), ada));
      expect(() => parsePageJson(json), template.key).not.toThrow();
      const ids: string[] = [];
      walk(json, (node) => { if (typeof node.attrs?.blockId === "string") ids.push(node.attrs.blockId); });
      expect(ids.length).toBeGreaterThan(5);
      expect(new Set(ids).size).toBe(ids.length);
      expect(stateFromJson(json).byteLength).toBeGreaterThan(0);
      // Nothing left to fill.
      expect(JSON.stringify(json)).not.toMatch(/\{\{/);
    }
  });

  it("gives each use new block ids (FR-24)", () => {
    const first = withFreshBlockIds(builtInTemplate("proposal")!.content());
    const second = withFreshBlockIds(builtInTemplate("proposal")!.content());
    expect(blocks(first)[0]!.attrs!.blockId).not.toBe(blocks(second)[0]!.attrs!.blockId);
  });

  it("ends the Proposal with \"Decisions this proposal asks for\" and a Decision to record block (FR-23)", () => {
    const content = blocks(builtInTemplate("proposal")!.content());
    const last = content.at(-1)!;
    const before = content.at(-2)!;
    expect(before.type).toBe("heading");
    expect(textOf(before)).toBe("Decisions this proposal asks for");
    expect(last.type).toBe("decisionDraft");
  });

  it("builds Meeting notes as FR-64 says: dated title, Attendees with mentions, Agenda, Notes, Decisions and Action items", () => {
    const template = builtInTemplate("meeting-notes")!;
    expect(fillTitle(template.title, ada)).toBe("Meeting notes 31 Dec 2026");
    const content = blocks(fillContent(template.content(), ada));
    const headings = content.filter((block) => block.type === "heading").map(textOf);
    expect(headings).toEqual(["Attendees", "Agenda", "Notes", "Decisions", "Action items"]);
    const attendees = content[content.findIndex((block) => textOf(block) === "Attendees") + 1]!;
    expect(attendees.content?.find((node) => node.type === "mention")?.attrs).toMatchObject({ id: ada.userId, label: "Ada Lovelace" });
    const decisions = content[content.findIndex((block) => textOf(block) === "Decisions") + 1]!;
    expect(decisions.type).toBe("decisionDraft");
    const actions = content.at(-1)!;
    expect(actions.type).toBe("taskList");
    expect(actions.content).toHaveLength(1);
    expect(textOf(actions)).toBe("");
    // The empty to-do has no owner yet, so it is not an action item for anyone.
    const tasks = extractTasks(withFreshBlockIds({ type: "doc", content }));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.assigneeId).toBeNull();
    // The attendee mention is a reference like any other.
    expect(extractReferences(withFreshBlockIds({ type: "doc", content })).filter((ref) => ref.kind === "MENTION").map((ref) => ref.targetUserId)).toEqual([ada.userId]);
  });
});

describe("filling a template", () => {
  it("writes the member's local day, spelled the same in every runtime", () => {
    const lateOnNewYearsEve = new Date("2026-12-31T23:30:00.000Z");
    expect(templateDate(lateOnNewYearsEve, "UTC")).toBe("31 Dec 2026");
    expect(templateDate(lateOnNewYearsEve, "Africa/Lagos")).toBe("1 Jan 2027");
    expect(templateDate(new Date("2027-01-01T03:00:00.000Z"), "America/Los_Angeles")).toBe("31 Dec 2026");
    expect(templateDate(new Date("2027-09-05T12:00:00.000Z"), "Europe/London")).toBe("5 Sep 2027");
    expect(templateDate(lateOnNewYearsEve, null)).toBe("31 Dec 2026");
    expect(templateDate(lateOnNewYearsEve, "Not/AZone")).toBe("31 Dec 2026");
  });

  it("fills {{date}} and {{me}} in text and titles, and keeps titles within 200 characters", () => {
    expect(fillText("Notes {{date}} by {{ me }}", ada)).toBe("Notes 31 Dec 2026 by Ada Lovelace");
    expect(fillText("No placeholders", ada)).toBe("No placeholders");
    expect(fillTitle("  Weekly update {{date}}  ", ada)).toBe("Weekly update 31 Dec 2026");
    expect(fillTitle(`${"x".repeat(195)} {{me}}`, ada)).toHaveLength(200);
  });

  it("turns the placeholder mention into the member, leaves other mentions, and drops text left empty", () => {
    const json: PageJson = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "mention", attrs: { id: ME_MENTION_ID, label: "{{me}}" } }, { type: "text", text: " and " }, { type: "mention", attrs: { id: "csam", label: "Sam" } }] },
        { type: "paragraph", content: [{ type: "text", text: "{{me}}", marks: [{ type: "bold" }] }] },
      ],
    };
    const filled = fillContent(json, { ...ada, me: "" });
    expect(blocks(filled)[0]!.content![0]!.attrs).toMatchObject({ id: ada.userId });
    expect(blocks(filled)[0]!.content![2]!.attrs).toEqual({ id: "csam", label: "Sam" });
    // "{{me}}" filled with an empty name leaves no empty text node behind.
    expect(blocks(filled)[1]!.content).toBeUndefined();
    expect(() => parsePageJson(filled)).not.toThrow();
  });

  it("knows an empty page from one with content (FR-26)", () => {
    expect(isEmptyContent(null)).toBe(true);
    expect(isEmptyContent({ type: "doc", content: [] })).toBe(true);
    expect(isEmptyContent({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph", content: [] }] })).toBe(true);
    expect(isEmptyContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }] })).toBe(false);
    expect(isEmptyContent({ type: "doc", content: [{ type: "horizontalRule" }] })).toBe(false);
  });
});
