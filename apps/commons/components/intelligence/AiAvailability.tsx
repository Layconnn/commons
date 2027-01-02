"use client";

import { Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";

import type { AiFeature, AiStateView } from "@repo/validators/intelligence";
import { aiStateMessage, FEATURE_LABELS } from "@/lib/ai/labels";

import { useAiState } from "./useAiState";

// One AI entry point's availability (H6 FRD, FR-1): its children only when AI
// is ready; otherwise exactly one state ("AI isn't set up on this server.",
// "AI is off in <workspace>.", paused, limit reached, busy), and nothing at
// all when the member hides AI features. Live: intelligence.changed,
// intelligence.usage and preferences.changed refresh the state.

export const intelligenceSettingsHref = (workspaceId: string) => `/workspace/${workspaceId}/settings#intelligence-title`;

// The sentence shown for a state that is not ready (null: ready or hidden).
export function availabilityMessage(state: AiStateView): string | null {
  return aiStateMessage(state, state.workspaceName, { long: state.state === "not_configured" });
}

export function AiAvailability({ workspaceId, feature, compact = false, children }: {
  workspaceId: string;
  feature: AiFeature;
  // A one-line notice for menus and buttons instead of the panel.
  compact?: boolean;
  children: ReactNode;
}) {
  const query = useAiState(workspaceId);
  const data = query.data;
  const { refetch } = query;
  // A busy pause ends on its own: look again once it has passed.
  const retryAfter = data?.state === "busy" ? data.retryAfterMs ?? 30_000 : null;
  useEffect(() => {
    if (retryAfter === null) return;
    const timer = window.setTimeout(() => void refetch(), Math.min(retryAfter + 500, 10 * 60_000));
    return () => window.clearTimeout(timer);
  }, [retryAfter, refetch]);

  // Unknown yet, or unavailable: an AI entry point stays absent.
  if (!data || data.state === "hidden") return null;
  if (data.state === "ready") return <>{children}</>;
  const message = availabilityMessage(data);
  if (!message) return null;
  const manage = data.canManage && (data.state === "off" || data.state === "paused")
    ? <Link href={intelligenceSettingsHref(workspaceId)} className="font-medium text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2">
      {data.state === "paused" ? "Review the new terms" : "Open Intelligence settings"}
    </Link>
    : null;

  if (compact) {
    return <p role="status" className="m-0 text-xs leading-5 text-text-muted">{message}{manage ? <> {manage}</> : null}</p>;
  }
  return <div role="status" aria-label={`${FEATURE_LABELS[feature]}: AI unavailable`} className="flex items-start gap-3 border-y border-border py-5">
    <span aria-hidden="true" className="mt-1 shrink-0 text-text-secondary"><Sparkles size={18} /></span>
    <div className="min-w-0">
      <p className="m-0 max-w-[66ch] text-text-primary">{message}</p>
      {manage ? <p className="m-0 mt-1">{manage}</p> : null}
    </div>
  </div>;
}
