import { describe, expect, it } from "vitest";

import { aiStateMessage, busyMessage, checkedLabel, draftedLabel, limitMessage, newSinceLabel, summaryLabel, VERDICT_LABELS } from "./labels";
import { CACHE_TTL_MS, OUTPUT_TOKENS, SOURCE_CHARS, USER_PER_DAY, WORKSPACE_PER_DAY } from "./limits";

// The words and numbers H6 shows (FRD, States and copy; FR-1, FR-5, NFR-10).
describe("AI labels", () => {
  it("shows exactly one sentence per state, and nothing when ready or hidden", () => {
    const terms = "free" as const;
    expect(aiStateMessage({ state: "ready", terms }, "Acme")).toBeNull();
    expect(aiStateMessage({ state: "hidden", terms }, "Acme")).toBeNull();
    expect(aiStateMessage({ state: "not_configured", terms }, "Acme")).toBe("AI isn't set up on this server.");
    expect(aiStateMessage({ state: "not_configured", terms }, "Acme", { long: true })).toBe("AI isn't set up on this server. Everything else works as usual.");
    expect(aiStateMessage({ state: "off", terms }, "Acme")).toBe("AI is off in Acme.");
    expect(aiStateMessage({ state: "off", terms }, "Acme", { long: true })).toBe("AI is off in Acme. A manager can turn it on in settings.");
    expect(aiStateMessage({ state: "paused", terms }, "Acme")).toBe("AI is paused until a manager accepts the new terms.");
    expect(aiStateMessage({ state: "busy", terms, retryAfterMs: 30_000 }, "Acme")).toBe("AI is busy. Try again in 30 seconds.");
    expect(aiStateMessage({ state: "limited", terms, limit: "user" }, "Acme")).toBe(limitMessage({ limit: "user" }, "Acme"));
  });

  it("names which limit was reached (FR-5)", () => {
    expect(limitMessage({ limit: "user" }, "Acme")).toBe(`You've used today's ${USER_PER_DAY} AI requests. They reset at 00:00 in your time zone.`);
    expect(limitMessage({ limit: "workspace" }, "Acme")).toBe(`Acme has used today's ${WORKSPACE_PER_DAY} AI requests. They reset at 00:00 UTC.`);
    expect(limitMessage({ limit: "app" }, "Acme")).toBe("Commons has used today's AI requests. They reset at 00:00 UTC.");
  });

  it("counts things in labels", () => {
    expect(busyMessage(0.2)).toBe("AI is busy. Try again in 1 seconds.");
    expect(summaryLabel(23)).toBe("AI summary of 23 changes. Check the sources.");
    expect(summaryLabel(1)).toBe("AI summary of 1 change. Check the sources.");
    expect(draftedLabel(23)).toBe("Drafted with AI from 23 replies. Check every field before proposing.");
    expect(checkedLabel(12)).toBe("Checked against 12 decisions");
    expect(newSinceLabel(4)).toBe("4 new things since this brief");
    expect(newSinceLabel(1)).toBe("1 new thing since this brief");
    expect(VERDICT_LABELS.CONTRADICTS).toBe("Possible contradiction");
  });

  it("caps every feature's sources and output (NFR-10) and caches as FR-16 says", () => {
    expect(SOURCE_CHARS).toEqual({ ASK: 36_000, CATCH_UP: 36_000, DRAFT: 30_000, CHECK: 16_000, DIGEST: 30_000 });
    expect(OUTPUT_TOKENS).toEqual({ ASK: 800, CATCH_UP: 900, DRAFT: 1_200, CHECK: 600, DIGEST: 500 });
    expect(CACHE_TTL_MS.ASK).toBe(15 * 60 * 1000);
    expect(CACHE_TTL_MS.CATCH_UP).toBe(6 * 60 * 60 * 1000);
    expect(CACHE_TTL_MS.DIGEST).toBe(48 * 60 * 60 * 1000);
  });
});
