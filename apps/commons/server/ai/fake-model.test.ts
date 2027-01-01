// @vitest-environment node
import { APICallError, generateText, NoObjectGeneratedError, Output, RetryError } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
});

import { askOutputSchema, briefOutputSchema, checkOutputSchema, digestBriefOutputSchema, draftOutputSchema } from "@repo/validators/intelligence";

import { fakeModel, lastFakePrompt, parseSources } from "./fake-model";
import { thinkingConfig } from "./config";

// The deterministic fake model (H6 FRD, NFR-11): schema-valid output citing
// the first sources, and marker strings that force each outcome.
const pack = [
  "<source id=\"S1\" type=\"decision\" title=\"Decision 7: Use Postgres\">Outcome: Use PostgreSQL.</source>",
  "<source id=\"S2\" type=\"comment\" title=\"Search\">Ada: agreed, one database.</source>",
].join("\n");

async function call<T>(schema: z.ZodType, prompt: string) {
  const result = await generateText({ model: fakeModel(), system: "rules", prompt, output: Output.object({ schema }), maxRetries: 0 });
  return result.output as T;
}

describe("the fake model", () => {
  it("reads the source ids it was given", () => {
    expect(parseSources(pack).map((source) => [source.id, source.title])).toEqual([["S1", "Decision 7: Use Postgres"], ["S2", "Search"]]);
  });

  it("answers every feature's schema, citing given sources", async () => {
    const ask = await call<{ status: string; paragraphs: { sources: string[] }[] }>(askOutputSchema, `Question: search?\n${pack}`);
    expect(ask.status).toBe("ANSWERED");
    expect(ask.paragraphs[0]!.sources).toEqual(["S1"]);
    const brief = await call<{ headline: { sources: string[] } }>(briefOutputSchema, pack);
    expect(brief.headline.sources).toEqual(["S1"]);
    const draft = await call<{ outcome: { sources: string[] } }>(draftOutputSchema, pack);
    expect(draft.outcome.sources).toEqual(["S1"]);
    const digest = await call<{ sentences: unknown[] }>(digestBriefOutputSchema, pack);
    expect(digest.sentences).toHaveLength(2);
    const check = await call<{ verdicts: { candidate: string; verdict: string; sources: string[] }[] }>(checkOutputSchema, pack.replace("one database.", "one database. __ai_contradicts__"));
    expect(check.verdicts).toEqual([expect.objectContaining({ candidate: "S2", verdict: "CONTRADICTS", sources: ["S1", "S2"] })]);
    expect(lastFakePrompt()?.system).toContain("rules");
  });

  it("says not found, cites unknown ids, or fails the schema on request", async () => {
    const notFound = await call<{ status: string }>(askOutputSchema, `__ai_not_found__\n${pack}`);
    expect(notFound.status).toBe("NOT_FOUND");
    const uncited = await call<{ paragraphs: { sources: string[] }[] }>(askOutputSchema, `__ai_uncited__\n${pack}`);
    expect(uncited.paragraphs[0]!.sources).toEqual(["S999"]);
    await expect(call(askOutputSchema, `__ai_invalid__\n${pack}`)).rejects.toSatisfy((error) => NoObjectGeneratedError.isInstance(error));
  });

  it("answers 429 with retry-after when busy, and waits for the timeout when slow", async () => {
    const busy = await call(askOutputSchema, `__ai_busy__\n${pack}`).catch((error: unknown) => error);
    const api = APICallError.isInstance(busy) ? busy : RetryError.isInstance(busy) ? busy.lastError : null;
    expect(APICallError.isInstance(api) && api.statusCode).toBe(429);
    expect(APICallError.isInstance(api) && api.responseHeaders?.["retry-after"]).toBe("30");
    const slow = await generateText({ model: fakeModel(), prompt: `__ai_slow__\n${pack}`, output: Output.object({ schema: askOutputSchema }), abortSignal: AbortSignal.timeout(50), maxRetries: 0 }).catch((error: unknown) => error);
    expect((slow as { name?: string }).name).toMatch(/TimeoutError|AbortError/);
  });
});

describe("model options", () => {
  it("sends Google's thinking option only to models known to take it", () => {
    expect(thinkingConfig("gemini-flash-lite-latest")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfig("gemini-3.5-flash-lite")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfig("gemini-2.5-flash-lite")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfig("gemini-2.0-flash")).toBeNull();
    expect(thinkingConfig("commons-fake")).toBeNull();
  });
});
