import type { AiState } from "@repo/validators/intelligence";

// Errors of the AI core (H6 TDD, AI core; FRD FR-1, NFR-2). Neither carries a
// question, prompt, source text or output.

// The cause of a PRECONDITION_FAILED refusal: the tRPC error formatter copies
// aiState into the error's data so the client shows the exact state.
export class AiStateCause extends Error {
  readonly aiState: AiState;

  constructor(aiState: AiState) {
    super(`AI ${aiState.state}`);
    this.name = "AiStateCause";
    this.aiState = aiState;
  }
}

// A model call that failed, reduced to a code, a status and nothing else
// before it reaches captureError (NFR-2).
export class AiCallError extends Error {
  readonly code: string;
  readonly status: number | null;

  constructor(code: string, status: number | null) {
    super(`AI call failed: ${code}${status ? ` (${status})` : ""}`);
    this.name = "AiCallError";
    this.code = code;
    this.status = status;
  }
}

export function aiStateFromCause(cause: unknown): AiState | undefined {
  if (cause instanceof AiStateCause) return cause.aiState;
  // tRPC may wrap a cause it did not create; keep the state, nothing else.
  if (cause && typeof cause === "object" && "aiState" in cause) {
    const value = (cause as { aiState?: unknown }).aiState;
    if (value && typeof value === "object" && typeof (value as { state?: unknown }).state === "string") return value as AiState;
  }
  return undefined;
}
