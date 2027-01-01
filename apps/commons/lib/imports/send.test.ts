import { describe, expect, it, vi } from "vitest";

import { countsText, importedFromText, progressText } from "./labels";
import { sendBatches } from "./send";
import type { ImportPlan } from "./types";

const counts = (next: Partial<ImportPlan["expected"]> = {}) => ({ pages: 0, databases: 0, rows: 0, tasks: 0, ...next });
const plan: ImportPlan = { kind: "MARKDOWN", name: "n", expected: counts({ pages: 3 }), warnings: [], batches: [1, 2, 3].map((n) => [{ type: "page", sourceKey: `${n}`, title: `${n}`, markdown: "", importedFrom: "n" }]) };
const wait = async () => undefined;
const failure = (code?: string) => Object.assign(new Error("no"), code ? { data: { code } } : {});

describe("sendBatches (FR-53)", () => {
  it("goes on from the last confirmed batch", async () => {
    const send = vi.fn(async () => undefined);
    await expect(sendBatches(plan, 1, { send, signal: new AbortController().signal, wait })).resolves.toBe("sent");
    expect(send.mock.calls.map((call) => (call as unknown[])[0])).toEqual([2, 3]);
  });
  it("waits out a busy moment and a lost connection, and stops at an answer", async () => {
    const send = vi.fn().mockRejectedValueOnce(failure("TOO_MANY_REQUESTS")).mockRejectedValueOnce(failure()).mockResolvedValue(undefined);
    await expect(sendBatches(plan, 2, { send, signal: new AbortController().signal, wait })).resolves.toBe("sent");
    expect(send).toHaveBeenCalledTimes(3);
    const refused = vi.fn().mockRejectedValue(failure("CONFLICT"));
    await expect(sendBatches(plan, 0, { send: refused, signal: new AbortController().signal, wait })).rejects.toThrow("no");
    expect(refused).toHaveBeenCalledTimes(1);
  });
  it("pauses between batches", async () => {
    const controller = new AbortController();
    const send = vi.fn(async () => { controller.abort(); });
    await expect(sendBatches(plan, 0, { send, signal: controller.signal, wait })).resolves.toBe("paused");
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("imports in words (FR-54)", () => {
  it("counts, progress and where it came from", () => {
    expect(countsText(counts({ pages: 640, databases: 2, rows: 1 }))).toBe("640 pages and 2 databases with 1 row");
    expect(countsText(counts())).toBe("nothing");
    expect(progressText(counts({ pages: 214 }), counts({ pages: 640, rows: 5 }))).toBe("Creating 214 of 640 pages…");
    const year = new Date().getFullYear();
    expect(importedFromText("NOTION", "Ada", new Date(year, 0, 3, 12))).toBe("Imported from Notion by Ada on 3 Jan");
  });
});
