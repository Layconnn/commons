"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { useGitHubStatus } from "@/hooks/useGitHub";

// Workspace settings → GitHub (work FRD, F12.1): a section that opens the
// GitHub settings page, with what is connected now. Live: github.changed
// refreshes github.status.
export function GitHubSettingsLink({ workspaceId }: { workspaceId: string }) {
  const status = useGitHubStatus(workspaceId);
  const data = status.data;
  const summary = !data ? "Pull requests, issues and commits linked to tasks and decisions."
    : !data.configured ? "Not set up on this server. You can still paste GitHub links into tasks and decisions."
      : data.connections.length ? data.connections.map((item) => `${item.accountLogin} (${item.repositoryCount === 1 ? "1 repository" : `${item.repositoryCount} repositories`})`).join(", ")
        : "Not connected yet.";
  return <section aria-labelledby="github-settings-title" className="mt-8">
    <h2 id="github-settings-title" className="type-canopy-label m-0">GitHub</h2>
    <Link href={`/workspace/${workspaceId}/settings/github`} className="mt-3 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface px-5 py-4 shadow-card hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring sm:px-6">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-text-primary">GitHub settings</span>
        <span className="block text-[0.8125rem] leading-6 text-text-muted wrap-anywhere">{summary}</span>
      </span>
      <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-text-muted" />
    </Link>
  </section>;
}
