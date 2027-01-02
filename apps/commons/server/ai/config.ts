import type { AiTerms } from "@repo/validators/intelligence";

import { APP_PER_DAY_DEFAULT } from "../../lib/ai/limits";
import { env } from "../env";

// AI configuration (H6 TDD, AI core; FRD FR-3, FR-10, NFR-3). The model id is
// written here and nowhere else.
export const AI_MODEL_DEFAULT = "gemini-flash-lite-latest";

export function aiModelId(): string {
  return env.AI_MODEL_ID ?? AI_MODEL_DEFAULT;
}

export function fakeModelEnabled(): boolean {
  return env.AI_FAKE_MODEL === "1";
}

// Configured: the key is set, or (tests only) the fake model is on.
export function aiConfigured(): boolean {
  return Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY) || fakeModelEnabled() || testModelInstalled;
}

// Terms the key's Google project is on: free (default) or paid (FR-3).
export function aiTerms(): AiTerms {
  return env.AI_DATA_TERMS ?? "free";
}

export const AI_TERMS_VERSION: Record<AiTerms, string> = { free: "free-2026-12", paid: "paid-2026-12" };

export function currentTermsVersion(): string {
  return AI_TERMS_VERSION[aiTerms()];
}

// The app-wide daily cap (FR-5); 0 stops every model call (TDD, Rollout).
export function appDailyCap(): number {
  return env.AI_DAILY_CAP ?? APP_PER_DAY_DEFAULT;
}

// Google's thinking option, only for models known to accept it: Gemini 3 and
// later (and the -latest aliases, which point at them) take a level; Gemini
// 2.5 Flash and Flash-Lite take a zero budget; anything else gets none.
export function thinkingConfig(modelId: string): { thinkingLevel: "minimal" } | { thinkingBudget: number } | null {
  if (/^gemini-2\.5-flash/.test(modelId)) return { thinkingBudget: 0 };
  if (/^gemini-(flash|flash-lite)-latest$/.test(modelId) || /^gemini-([3-9]|\d{2,})(\.\d+)?-flash/.test(modelId)) return { thinkingLevel: "minimal" };
  return null;
}

// Set by setModelForTests (server/ai/model.ts) so real-database suites count
// as configured without the environment variable.
let testModelInstalled = false;
export function markTestModel(installed: boolean): void {
  testModelInstalled = installed;
}
