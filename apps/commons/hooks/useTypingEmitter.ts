"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";

import { TYPING_ENABLED, TYPING_THROTTLE_SECONDS } from "@/lib/realtime/limits";
import { trpc } from "@/lib/trpc/api-client";

// Sends typing notices while the member types (real time FRD, F9, FR-33): at
// most one presence.typing call per 3 seconds; the server throttles again
// (NFR-10) and decides who hears it. Failures are ignored: typing is a hint.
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

const THROTTLE_MS = TYPING_THROTTLE_SECONDS * 1000;

export function useTypingEmitter({ workspaceId, conversationId, enabled }: TypingEmitterOptions): TypingEmitter {
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  useEffect(() => { utilsRef.current = utils; });
  const lastSent = useRef(0);

  // A new conversation starts a fresh throttle.
  useEffect(() => { lastSent.current = 0; }, [conversationId]);

  const onInput = useCallback(() => {
    if (!enabled || !TYPING_ENABLED || !workspaceId || !conversationId) return;
    const now = Date.now();
    if (now - lastSent.current < THROTTLE_MS) return;
    lastSent.current = now;
    void utilsRef.current.client.presence.typing.mutate({ workspaceId, conversationId }).catch(() => undefined);
  }, [enabled, workspaceId, conversationId]);

  // Others clear the line when the message arrives; the next keystroke may
  // say "typing" again straight away.
  const onSent = useCallback(() => { lastSent.current = 0; }, []);

  return useMemo(() => ({ onInput, onSent }), [onInput, onSent]);
}
