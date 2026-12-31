"use client";

import { trpc } from "@/lib/trpc/api-client";

// The AI state of a workspace for this member (H6 FRD, FR-1): ready, not
// configured, off, paused, hidden, limited or busy, plus the requests left
// today. Complete in row 1; refreshed live by intelligence.changed,
// intelligence.usage and preferences.changed.
export function useAiState(workspaceId: string | undefined) {
  return trpc.intelligence.state.useQuery({ workspaceId: workspaceId ?? "" }, { enabled: Boolean(workspaceId), staleTime: 30_000 });
}
