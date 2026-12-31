"use client";

import { trpc } from "@/lib/trpc/api-client";

// GitHub for a workspace (work FRD, F12, F13; FR-47 to FR-54). Live notices
// refresh these in other tabs (lib/live/rules.ts, "github.changed"); here a
// change refreshes this tab at once.

export type GitHubTarget = { taskId: string } | { decisionId: string };

export function useGitHubStatus(workspaceId: string) {
  return trpc.github.status.useQuery({ workspaceId }, { enabled: Boolean(workspaceId), staleTime: 60_000 });
}

export function useGitHubConnection(workspaceId: string) {
  return trpc.github.connection.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useGitHubLinks(workspaceId: string, target: GitHubTarget) {
  const forTask = trpc.github.linksForTask.useQuery(
    { workspaceId, taskId: "taskId" in target ? target.taskId : "" },
    { enabled: Boolean(workspaceId) && "taskId" in target, retry: false },
  );
  const forDecision = trpc.github.linksForDecision.useQuery(
    { workspaceId, decisionId: "decisionId" in target ? target.decisionId : "" },
    { enabled: Boolean(workspaceId) && "decisionId" in target, retry: false },
  );
  return "taskId" in target ? forTask : forDecision;
}

export function useGitHubLinkActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.github.linksForTask.invalidate({ workspaceId }),
    utils.github.linksForDecision.invalidate({ workspaceId }),
  ]);
  return {
    add: trpc.github.addLink.useMutation({ onSuccess: refresh }),
    remove: trpc.github.removeLink.useMutation({ onSuccess: refresh, onError: refresh }),
    refreshLink: trpc.github.refreshLink.useMutation({ onSuccess: refresh }),
  };
}

export function useGitHubConnectionActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.github.connection.invalidate({ workspaceId }),
    utils.github.status.invalidate({ workspaceId }),
    utils.github.repositories.invalidate({ workspaceId }),
  ]);
  return {
    connectUrl: trpc.github.connectUrl.useMutation(),
    setOptions: trpc.github.setOptions.useMutation({ onSuccess: refresh, onError: refresh }),
    disconnect: trpc.github.disconnect.useMutation({ onSuccess: refresh }),
  };
}

// A plain sentence for a GitHub mutation's error (never GitHub's own text).
export function githubError(error: { data?: { code?: string } | null; message?: string } | null | undefined, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "CONFLICT" || code === "BAD_REQUEST" || code === "PRECONDITION_FAILED" || code === "NOT_FOUND") return error.message || fallback;
  if (code === "FORBIDDEN") return error.message || "Only a workspace owner or admin can change this.";
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  if (code === "SERVICE_UNAVAILABLE") return "GitHub didn't answer. Try again.";
  return fallback;
}
