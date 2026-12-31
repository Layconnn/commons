import type { PropertyDef } from "@repo/validators/database";
import { describe, expect, it } from "vitest";

import { csvField, databaseCsv, toCsv } from "./csv";

describe("CSV writer (FR-74)", () => {
  it("quotes commas, quotes and line breaks, with CRLF line ends (RFC 4180)", () => {
    expect(toCsv([["a", "b,c"], ["say \"hi\"", "two\nlines"]])).toBe("a,\"b,c\"\r\n\"say \"\"hi\"\"\",\"two\nlines\"\r\n");
  });

  it("defuses cells that a spreadsheet would run as a formula", () => {
    expect(csvField("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("-2")).toBe("'-2");
    expect(csvField("@cmd")).toBe("'@cmd");
    expect(csvField("=1,2")).toBe("\"'=1,2\"");
    expect(csvField("plain")).toBe("plain");
  });

  it("writes a database: the title first, every property in order, values meant to be read back", () => {
    const properties: PropertyDef[] = [
      { id: "p_status", name: "Status", type: "select", options: [{ id: "o_won", label: "Won", color: "green" }] },
      { id: "title", name: "Vendor", type: "title" },
      { id: "p_tags", name: "Tags", type: "multiSelect", options: [{ id: "t1", label: "EU", color: "blue" }, { id: "t2", label: "Cheap", color: "gray" }] },
      { id: "p_cost", name: "Cost", type: "number", format: "percent" },
      { id: "p_due", name: "Due", type: "date" },
      { id: "p_ok", name: "Signed", type: "checkbox" },
      { id: "p_who", name: "Owner", type: "person" },
      { id: "p_dec", name: "Decision", type: "decision" },
      { id: "p_made", name: "Created", type: "createdTime" },
    ];
    const csv = databaseCsv(properties, [
      {
        title: "Acme, Inc.",
        cells: {
          p_status: { type: "select", value: "o_won" },
          p_tags: { type: "multiSelect", value: ["t1", "t2"] },
          p_cost: { type: "number", value: 12.5 },
          p_due: { type: "date", value: "2027-01-15", time: "09:30" },
          p_ok: { type: "checkbox", value: true },
          p_who: { type: "personView", value: "u1", label: "Ada Lovelace" },
          p_dec: { type: "decisionView", value: "d1", status: "DECIDED", question: "Use Acme" },
          p_made: { type: "time", value: new Date("2027-01-01T10:00:00Z") },
        },
      },
      { title: "Globex", cells: { p_ok: { type: "checkbox", value: false }, p_dec: { type: "decisionView", value: "d2", status: null, question: null } } },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "Vendor,Status,Tags,Cost,Due,Signed,Owner,Decision,Created",
      "\"Acme, Inc.\",Won,EU; Cheap,12.5,2027-01-15 09:30,true,Ada Lovelace,Use Acme (Decided),2027-01-01T10:00:00.000Z",
      "Globex,,,,,false,,,",
      "",
    ]);
  });
});
