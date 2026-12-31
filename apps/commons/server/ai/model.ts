import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

import { env } from "../env";
import { aiModelId, fakeModelEnabled, markTestModel } from "./config";
import { fakeModel } from "./fake-model";

// The one model (H6 TDD, AI core; FRD FR-10, NFR-3, NFR-11): the fake model
// when AI_FAKE_MODEL=1 (refused in production by server/env.ts), Gemini when
// the key is set, otherwise none, and every AI surface says it isn't set up.
let testModel: LanguageModel | null = null;
let fake: LanguageModel | null = null;
let google: ReturnType<typeof createGoogleGenerativeAI> | null = null;

export function getModel(): LanguageModel | null {
  if (testModel) return testModel;
  if (fakeModelEnabled()) return (fake ??= fakeModel());
  if (env.GOOGLE_GENERATIVE_AI_API_KEY) {
    google ??= createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY });
    return google(aiModelId());
  }
  return null;
}

// Real-database suites install the fake (or a mock) here; null removes it.
export function setModelForTests(model: LanguageModel | null): void {
  testModel = model;
  markTestModel(Boolean(model));
}
