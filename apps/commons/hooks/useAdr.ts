"use client";

import { trpc } from "@/lib/trpc/api-client";

// ADR export (work FRD, F16, FR-71 to FR-75). The files themselves are plain
// downloads (adrDownloadUrl, adrZipUrl); these are the queries around them.
// Publish status and targets refresh live on github.changed.

export function adrDownloadUrl(decisionId: string, names = true): string {
  return `/api/decisions/${encodeURIComponent(decisionId)}/adr${names ? "" : "?names=0"}`;
}

export function adrZipUrl(workspaceId: string, options: { types: readonly string[]; statuses: readonly string[]; names: boolean }): string {
  const params = new URLSearchParams();
  if (options.types.length) params.set("types", options.types.join(","));
  params.set("statuses", options.statuses.join(","));
  params.set("names", options.names ? "1" : "0");
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/adr?${params.toString()}`;
}

export function useGitHubSetup(workspaceId: string, enabled = true) {
  return trpc.github.status.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) && enabled });
}

export function useAdrPublishStatus(workspaceId: string, enabled = true) {
  return trpc.adr.publishStatus.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) && enabled });
}

export function useAdrPublishTargets(workspaceId: string, enabled = true) {
  return trpc.adr.publishTargets.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) && enabled });
}

export function useAdrPublish(workspaceId: string) {
  const utils = trpc.useUtils();
  return trpc.adr.publish.useMutation({
    onSuccess: () => {
      void utils.adr.publishStatus.invalidate({ workspaceId });
    },
  });
}

export function useDecisionByNumber(workspaceId: string, number: number | null) {
  return trpc.adr.byNumber.useQuery({ workspaceId, number: number ?? 1 }, { enabled: Boolean(workspaceId) && number !== null, retry: false });
}
