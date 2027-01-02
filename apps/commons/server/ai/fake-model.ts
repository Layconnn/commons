import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// The deterministic fake model (H6 TDD, AI core; FRD NFR-11). Tests and CI
// use it instead of Gemini: it reads the prompt, finds the source ids it was
// given, and answers with JSON valid for the feature's schema, citing the
// first one or two sources. Marker strings anywhere in the prompt force an
// outcome:
//   __ai_not_found__  the feature's "not found" answer
//   __ai_invalid__    output that fails the schema
//   __ai_busy__       a 429 with retry-after: 30
//   __ai_slow__       waits until the call's timeout aborts it
//   __ai_uncited__    cites only ids that were not given
// and, for checks, __ai_duplicate__, __ai_contradicts__ or __ai_unrelated__
// in a candidate's text picks its verdict (RELATED otherwise).
export const FAKE_MARKERS = {
  notFound: "__ai_not_found__",
  invalid: "__ai_invalid__",
  busy: "__ai_busy__",
  slow: "__ai_slow__",
  uncited: "__ai_uncited__",
  duplicate: "__ai_duplicate__",
  contradicts: "__ai_contradicts__",
  unrelated: "__ai_unrelated__",
} as const;

export const FAKE_MODEL_ID = "commons-fake";

type CallOptions = Parameters<MockLanguageModelV4["doGenerate"]>[0];
type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type FakeSource = { id: string; title: string; type: string; text: string };

let lastPrompt: { system: string; user: string } | null = null;

// The last prompt the fake model received, for tests (NFR-12, NFR-13).
export function lastFakePrompt(): { system: string; user: string } | null {
  return lastPrompt;
}

export function resetFakePrompt(): void {
  lastPrompt = null;
}

function promptText(options: CallOptions): { system: string; user: string } {
  let system = "";
  let user = "";
  for (const message of options.prompt) {
    if (message.role === "system") system += `${message.content}\n`;
    else if (message.role === "user") {
      for (const part of message.content) if (part.type === "text") user += `${part.text}\n`;
    }
  }
  return { system, user };
}

const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "";

export function parseSources(user: string): FakeSource[] {
  const sources: FakeSource[] = [];
  for (const match of user.matchAll(/<source\b([^>]*)>([\s\S]*?)<\/source>/g)) {
    const tag = match[1] ?? "";
    sources.push({ id: attribute(tag, "id"), title: attribute(tag, "title"), type: attribute(tag, "type"), text: (match[2] ?? "").trim() });
  }
  return sources.filter((source) => source.id);
}

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// The answer's shape follows the JSON schema the call asked for.
function featureOf(options: CallOptions): "ask" | "brief" | "draft" | "check" | "digest" | "unknown" {
  const format = options.responseFormat;
  const properties = format && format.type === "json" && format.schema && typeof format.schema === "object"
    ? Object.keys((format.schema as { properties?: Record<string, unknown> }).properties ?? {})
    : [];
  if (properties.includes("paragraphs")) return "ask";
  if (properties.includes("headline")) return "brief";
  if (properties.includes("verdicts")) return "check";
  if (properties.includes("sentences")) return "digest";
  if (properties.includes("disagreement")) return "draft";
  return "unknown";
}

function answer(feature: ReturnType<typeof featureOf>, sources: FakeSource[], user: string): unknown {
  const notFound = user.includes(FAKE_MARKERS.notFound);
  const cite = (index: number) => (user.includes(FAKE_MARKERS.uncited) ? ["S999"] : sources[index] ? [sources[index]!.id] : []);
  const first = sources[0];
  const second = sources[1] ?? sources[0];
  const line = (source: FakeSource | undefined, max: number) => (source ? short(`${source.title || "A source"}: ${source.text}`, max) : "");
  switch (feature) {
    case "ask":
      if (notFound || !first) return { status: "NOT_FOUND", paragraphs: [], followUps: [] };
      return {
        status: "ANSWERED",
        paragraphs: [
          { text: line(first, 400), sources: cite(0) },
          ...(sources.length > 1 ? [{ text: line(second, 400), sources: [...cite(0), ...cite(1)] }] : []),
        ],
        followUps: ["Who decided this?"],
      };
    case "brief":
      if (notFound || !first) return { headline: { text: "", sources: [] }, sections: [] };
      return {
        headline: { text: short(`Changes include ${first.title || "updates"}.`, 160), sources: cite(0) },
        sections: [{ title: "Decisions", bullets: sources.slice(0, 3).map((source, index) => ({ text: line(source, 200), sources: cite(index) })) }],
      };
    case "digest":
      if (notFound || !first) return { sentences: [] };
      return { sentences: sources.slice(0, 2).map((source, index) => ({ text: line(source, 200), sources: cite(index) })) };
    case "draft":
      if (notFound || !first) {
        return { question: null, type: "GENERAL", outcome: null, rationale: null, alternatives: [], followUps: [], openQuestions: [], disagreement: [] };
      }
      return {
        question: { text: short(`Should we follow ${first.title || "this proposal"}?`, 200), sources: cite(0) },
        type: "GENERAL",
        outcome: { text: line(first, 300), sources: cite(0) },
        rationale: { text: line(second, 600), sources: cite(sources.length > 1 ? 1 : 0) },
        alternatives: [],
        followUps: [],
        openQuestions: [],
        disagreement: [],
      };
    case "check": {
      if (notFound) return { verdicts: [] };
      const [draft, ...candidates] = sources;
      return {
        verdicts: candidates.map((candidate) => {
          const marked = `${candidate.text} ${draft?.text ?? ""}`;
          const verdict = marked.includes(FAKE_MARKERS.contradicts) ? "CONTRADICTS"
            : marked.includes(FAKE_MARKERS.duplicate) ? "DUPLICATE"
              : marked.includes(FAKE_MARKERS.unrelated) ? "UNRELATED" : "RELATED";
          return {
            candidate: candidate.id,
            verdict,
            reason: short(`This proposal and ${candidate.title || candidate.id} cover the same ground.`, 240),
            sources: user.includes(FAKE_MARKERS.uncited) ? ["S999"] : [draft?.id ?? "S1", candidate.id],
          };
        }),
      };
    }
    default:
      return {};
  }
}

function waitForAbort(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error("The fake model waited too long.")), 120_000);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("Aborted."));
    }, { once: true });
  });
}

export function fakeModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    provider: "commons",
    modelId: FAKE_MODEL_ID,
    doGenerate: async (options: CallOptions): Promise<GenerateResult> => {
      const prompt = promptText(options);
      lastPrompt = prompt;
      const { user } = prompt;
      if (user.includes(FAKE_MARKERS.busy)) {
        throw new APICallError({
          message: "Resource has been exhausted.",
          url: "https://fake.commons.local/generate",
          requestBodyValues: {},
          statusCode: 429,
          responseHeaders: { "retry-after": "30" },
          isRetryable: false,
        });
      }
      if (user.includes(FAKE_MARKERS.slow)) await waitForAbort(options.abortSignal);
      const text = user.includes(FAKE_MARKERS.invalid) ? "{\"status\": \"not quite" : JSON.stringify(answer(featureOf(options), parseSources(user), user));
      const inputTokens = Math.ceil((prompt.system.length + user.length) / 4);
      const outputTokens = Math.ceil(text.length / 4);
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: inputTokens, noCache: inputTokens, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: outputTokens, text: outputTokens, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}
