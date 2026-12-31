"use client";

import { useEffect } from "react";

import { VISIT_WRITE_MS } from "@/lib/ai/limits";
import { trpc } from "@/lib/trpc/api-client";

// Visits (H6 FRD, FR-17): a workspace page that is shown and visible counts
// as activity. Tells the server on mount, when the page becomes visible
// again, and every 5 minutes while visible; the server writes at most every
// 5 minutes and moves "since your last visit" after a 2-hour gap.
export function useWorkspaceVisit(workspaceId: string | undefined) {
  // mutate is stable across renders (TanStack Query).
  const { mutate } = trpc.intelligence.touch.useMutation();

  useEffect(() => {
    if (!workspaceId) return;
    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    // Failures are harmless: the next touch tries again.
    const send = () => { if (visible()) mutate({ workspaceId }, { onError: () => undefined }); };
    send();
    const timer = window.setInterval(send, VISIT_WRITE_MS);
    const onVisibility = () => { if (visible()) send(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [workspaceId, mutate]);
}
