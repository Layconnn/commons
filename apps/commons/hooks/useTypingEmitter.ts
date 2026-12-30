"use client";

// Sends typing notices while the member types (real time FRD, F9, FR-33): at
// most one presence.typing call per 3 seconds; the server throttles again.
// Cross-row stub (real time TDD, Client): row 5 replaces the body. Until then
// it sends nothing.
export type TypingEmitterOptions = {
  workspaceId: string;
  conversationId: string;
  enabled: boolean;
};

export type TypingEmitter = {
  // Call on every change of the composer's text.
  onInput: () => void;
  // Call after a send, so the typing line clears at once.
  onSent: () => void;
};

const idle: TypingEmitter = { onInput: () => undefined, onSent: () => undefined };

export function useTypingEmitter(options: TypingEmitterOptions): TypingEmitter {
  void options;
  return idle;
}
