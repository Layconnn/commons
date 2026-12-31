import { APICallError, generateText, NoObjectGeneratedError, Output, RetryError } from "ai";
import type { z } from "zod";

import type { AiFeature, AiOutcome, AiState, SourceView } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { AI_COPY } from "../../lib/ai/labels";
import { CACHE_TTL_MS, OUTPUT_TOKENS, TEMPERATURE, TIMEOUT_MS } from "../../lib/ai/limits";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { cacheKey, readCache, sourceHash, writeCache } from "./cache";
import { citedIds, resolveCitations, validateCited, type CitedPath } from "./citations";
import { aiModelId, aiTerms, thinkingConfig } from "./config";
import { AiCallError } from "./errors";
import { getModel } from "./model";
import { sourcesBlock, SYSTEM_RULES } from "./prompt";
import { busyFor, markBusy, releaseAiRequest, reserveAiRequest, retryAfterMs } from "./quota";
import { sourceViews, toSourceRef, type Source, type SourceRef } from "./sources";
import { aiRefusal, aiWorkspaceState, requireAiReady } from "./state";
import { recordAiUsage, type UsageRecord } from "./usage";

// The one guarded call (H6 TDD, AI core; FRD FR-1, FR-5 to FR-7, FR-10,
// FR-11, FR-16, NFR-2). Every model call goes through runAi: availability,
// the cache, quotas and the busy pause before; structured output and
// citations validated after; one content-free usage row; Commons-built
// links. Nothing here logs a prompt, a source or an output.

type Db = Prisma.TransactionClient;

export type RunAiOptions<T> = {
  feature: AiFeature;
  db?: Db;
  // null for the digest brief (no member, shared output).
  viewer: { userId: string } | null;
  workspaceId: string;
  schema: z.ZodType<T>;
  // The feature's instructions, after SYSTEM_RULES.
  system: string;
  // The user prompt; sourcesBlock(sources) by default.
  buildPrompt?: (sources: Source[]) => string;
  sources: Source[];
  // What else makes two requests the same (scope, normalized question, window).
  cacheKeyParts: unknown[];
  cacheTtlMs?: number;
  // Shared by design: one entry for every member (checks, the digest brief).
  shared?: boolean;
  maxOutputTokens?: number;
  timeoutMs?: number;
  // Paths of the elements that must cite (citations.ts).
  citedElements: CitedPath[];
  // The model said the sources do not answer (FR-29).
  isNotFound?: (output: T) => boolean;
  now?: Date;
};

export type RunAiResult<T> =
  | {
      status: "ok";
      output: T;
      // The whole pack in order (numbers follow it), and the cited ones as shown.
      sources: SourceRef[];
      views: SourceView[];
      usageId: string;
      cacheId: string | null;
      cached: boolean;
      dropped: number;
    }
  | { status: "not_found"; reason: "no_sources" | "model" | "uncited"; usageId: string | null; cached: boolean };

// A failed call: the message the member sees, and a cause without content.
function failure(message: string, cause: AiCallError): AppError {
  return new AppError("SERVICE_UNAVAILABLE", message, { cause });
}

function apiError(error: unknown): APICallError | null {
  if (APICallError.isInstance(error)) return error;
  if (RetryError.isInstance(error) && APICallError.isInstance(error.lastError)) return error.lastError;
  return null;
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") return true;
  if (RetryError.isInstance(error)) return isTimeout(error.lastError);
  return false;
}

function isExhausted(error: APICallError): boolean {
  return error.statusCode === 429 || /RESOURCE_EXHAUSTED/i.test(error.responseBody ?? "") || /RESOURCE_EXHAUSTED/i.test(error.message);
}

export async function runAi<T>(options: RunAiOptions<T>): Promise<RunAiResult<T>> {
  const db = options.db ?? prismaTx;
  const now = options.now ?? new Date();
  const started = Date.now();
  const userId = options.viewer?.userId ?? null;
  const terms = aiTerms();
  const languageModel = getModel();
  // The model id the usage row names: the configured one, or the fake's.
  const model = languageModel && typeof languageModel === "object" ? languageModel.modelId : aiModelId();
  const usage = (outcome: AiOutcome, extra: { inputTokens?: number; outputTokens?: number; sourceCount?: number } = {}) =>
    recordUsage(db, { workspaceId: options.workspaceId, userId, feature: options.feature, model, outcome, latencyMs: Date.now() - started, ...extra });

  // 1. Availability (FR-1): anything but ready is refused before any work.
  let timeZone = "UTC";
  let workspaceName = "";
  if (options.viewer) {
    try {
      const context = await requireAiReady(db, options.viewer.userId, options.workspaceId, now);
      timeZone = context.timeZone;
      workspaceName = context.workspaceName;
    } catch (error) {
      await recordRefusal(error, usage);
      throw error;
    }
  } else {
    const state = await aiWorkspaceState(db, options.workspaceId, now);
    workspaceName = state.workspaceName;
    if (state.state !== "ready") {
      await usage(state.state === "busy" ? "BUSY" : "UNAVAILABLE");
      throw aiRefusal(state, state.workspaceName);
    }
  }

  // 2. Nothing to read: not found without a model call or a quota (FR-29).
  if (!options.sources.length) {
    const usageId = await usage("NOT_FOUND");
    return { status: "not_found", reason: "no_sources", usageId: String(usageId), cached: false };
  }

  // 3. The cache (FR-16): a hit costs no quota, and its citations are
  // re-checked against what the viewer can read today (FR-48).
  const refs = options.sources.map(toSourceRef);
  const hash = sourceHash(refs);
  const key = cacheKey({ feature: options.feature, viewer: options.shared ? null : userId, workspaceId: options.workspaceId, keyParts: options.cacheKeyParts, sourceHash: hash });
  const hit = await readCache<T>(key, db, now);
  if (hit) {
    const viewer = userId ? { userId, terms } : { digestWorkspaceId: options.workspaceId };
    const resolved = await resolveCitations(db, viewer, hit.output, hit.sources, options.citedElements);
    const usageId = await usage("CACHED", { sourceCount: resolved.sources.length });
    if (!resolved.kept) return { status: "not_found", reason: "uncited", usageId: String(usageId), cached: true };
    return {
      status: "ok", output: resolved.output, sources: resolved.sources, views: sourceViews(resolved.sources, citedIds(resolved.output, options.citedElements)),
      usageId: String(usageId), cacheId: hit.id, cached: true, dropped: resolved.dropped,
    };
  }

  // 4. Quotas and the busy pause (FR-5, FR-6).
  const pause = await busyFor(now.getTime());
  if (pause > 0) {
    await usage("BUSY");
    throw aiRefusal({ state: "busy", terms, retryAfterMs: pause }, workspaceName);
  }
  let reservation: { keys: string[] } = { keys: [] };
  if (userId) {
    try {
      reservation = await reserveAiRequest({ userId, workspaceId: options.workspaceId, timeZone, now, workspaceName }, db);
    } catch (error) {
      await usage("LIMITED");
      throw error;
    }
  } else {
    // The digest counts against the workspace and the app, as Commons.
    try {
      reservation = await reserveAiRequest({ userId: `digest:${options.workspaceId}`, workspaceId: options.workspaceId, timeZone: "UTC", now, workspaceName }, db);
    } catch (error) {
      await usage("LIMITED");
      throw error;
    }
  }
  if (!languageModel) {
    await releaseAiRequest(reservation);
    await usage("UNAVAILABLE");
    throw aiRefusal({ state: "not_configured", terms }, workspaceName);
  }

  // 5. The call (FR-10): structured output, temperature 0.2, bounded output,
  // a timeout, one retry, no tools, telemetry off.
  const thinking = thinkingConfig(model);
  let output: T;
  let tokens: { inputTokens?: number; outputTokens?: number };
  try {
    const result = await generateText({
      model: languageModel,
      system: `${SYSTEM_RULES}\n\n${options.system}`,
      prompt: (options.buildPrompt ?? sourcesBlock)(options.sources),
      output: Output.object({ schema: options.schema }),
      temperature: TEMPERATURE,
      maxOutputTokens: options.maxOutputTokens ?? OUTPUT_TOKENS[options.feature],
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      experimental_telemetry: { isEnabled: false },
      providerOptions: { google: { structuredOutputs: true, ...(thinking ? { thinkingConfig: thinking } : {}) } },
    });
    output = result.output as T;
    tokens = { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens };
  } catch (error) {
    const api = apiError(error);
    if (api && isExhausted(api)) {
      const wait = retryAfterMs(api.responseHeaders?.["retry-after"]);
      await markBusy(wait);
      await usage("BUSY", { sourceCount: refs.length });
      throw aiRefusal({ state: "busy", terms, retryAfterMs: wait } satisfies AiState, workspaceName);
    }
    if (isTimeout(error)) {
      await usage("ERROR", { sourceCount: refs.length });
      throw failure(AI_COPY.tooSlow, new AiCallError("timeout", null));
    }
    if (NoObjectGeneratedError.isInstance(error)) {
      await usage("INVALID", { sourceCount: refs.length });
      throw failure(AI_COPY.invalid, new AiCallError("invalid", null));
    }
    const status = api?.statusCode ?? null;
    const code = api ? "api" : "unknown";
    // Reduced to a code and a status before it is reported (NFR-2).
    captureError(new AiCallError(code, status), { feature: options.feature, model });
    await usage("ERROR", { sourceCount: refs.length });
    throw failure(AI_COPY.error, new AiCallError(code, status));
  }

  // 6. Citations or nothing (FR-11).
  const checked = validateCited(output, options.citedElements, refs.map((ref) => ref.id));
  if (options.isNotFound?.(output) || !checked.kept) {
    const usageId = await usage("NOT_FOUND", { ...tokens, sourceCount: refs.length });
    return { status: "not_found", reason: options.isNotFound?.(output) ? "model" : "uncited", usageId: String(usageId), cached: false };
  }

  // 7. One usage row, the cache entry, and the usage notice.
  const usageId = await usage("OK", { ...tokens, sourceCount: refs.length });
  const cacheId = await writeCache({
    key, workspaceId: options.workspaceId, userId: options.shared ? null : userId, feature: options.feature,
    output: checked.output, sources: refs, sourceHash: hash, usageId, ttlMs: options.cacheTtlMs ?? CACHE_TTL_MS[options.feature],
  }, db, now);
  emitLive({ k: "intelligence.usage", w: options.workspaceId, ...(userId ? { by: userId } : {}) });
  return {
    status: "ok", output: checked.output, sources: refs, views: sourceViews(refs, citedIds(checked.output, options.citedElements)),
    usageId: String(usageId), cacheId, cached: false, dropped: checked.dropped,
  };
}

function recordUsage(db: Db, record: UsageRecord): Promise<bigint> {
  return recordAiUsage(record, db);
}

// A refusal before the call still leaves one usage row (FR-7), except for
// people who are not members (nothing to record against).
async function recordRefusal(error: unknown, usage: (outcome: AiOutcome) => Promise<bigint>): Promise<void> {
  if (!(error instanceof AppError) || error.code !== "PRECONDITION_FAILED") return;
  const state = (error.cause as { aiState?: AiState } | undefined)?.aiState?.state;
  await usage(state === "busy" ? "BUSY" : state === "limited" ? "LIMITED" : "UNAVAILABLE");
}
