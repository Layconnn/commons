import { expect, it } from "vitest";

import { premiseListSchema, type PremiseEntry } from "@repo/validators/premise";
import { SAMPLE_ENTRIES } from "./sample";
import type { NoticeEntry } from "./types";

// What GET /api/premises/match returns is what the notices read: the line
// below stops compiling if a field goes missing.
const asNotice = (entry: PremiseEntry): NoticeEntry => entry;

it("an entry of the list keeps every field a notice shows", () => {
  const sent = SAMPLE_ENTRIES.map(({ sample, ...entry }) => ({ ...entry, match: { names: [sample.source.slice(0, 20)] } }));
  const { entries } = premiseListSchema.parse(JSON.parse(JSON.stringify({ entries: sent })));
  expect(entries.map(asNotice)).toEqual(sent);
  expect(entries.find((entry) => entry.number === 31)).toMatchObject({ brokenFrom: "7.4", holdsWhen: "Version 7.2 and earlier keep the license." });
  expect(entries.find((entry) => entry.number === 70)?.seenOn).toBe("2027-01-01");
});
