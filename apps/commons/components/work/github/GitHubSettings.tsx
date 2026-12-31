"use client";

<<<<<<< HEAD
import { GitBranch, GitPullRequest, Link2, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { githubError, useGitHubConnection, useGitHubConnectionActions } from "@/hooks/useGitHub";
import { EMPTY_COPY, ERROR_COPY } from "@/lib/work/labels";

import { ConnectionCard } from "./ConnectionCard";
=======
import { GitHubTemplatesOffer } from "@/components/work/automations/GitHubTemplatesOffer";
>>>>>>> a8586c8 (Commons: Automations: rules, builder, templates, run log and safety limits (H5 FR-61 to FR-70))

// Workspace settings, GitHub (work FRD, F12, FR-47 to FR-49, FR-59): not set
// up, Connect GitHub (managers), the connections with their repositories,
// the comment setting and Disconnect, and how linking works. The setup
// route comes back here with ?connected=, ?error= or ?choose= (several
// installations to pick from). Live: github.changed refetches the
// connections (lib/live/rules.ts), so a repository added on GitHub appears
// in every open tab.
export type GitHubSettingsProps = { workspaceId: string };

<<<<<<< HEAD
const PREFIX = /^[A-Z][A-Z0-9]{1,4}$/;
type Choice = { i: number; l: string; t: string };

function failureCopy(code: string | null, prefix: string | null): string | null {
  switch (code) {
    case null: return null;
    case "not-set-up": return EMPTY_COPY.githubNotSetUp;
    case "no-installation": return "Your GitHub account has no installation of the Commons app yet. Use Connect GitHub to install it.";
    case "prefix": return ERROR_COPY.prefixTaken(prefix && PREFIX.test(prefix) ? prefix : "this prefix");
    default: return ERROR_COPY.connectionFailed;
  }
}

// The installations offered in a ticket, for display only: the setup route
// verifies the ticket when a choice comes back.
export function pickChoices(ticket: string): Choice[] {
  try {
    const payload = ticket.split(".")[0] ?? "";
    const text = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const parsed = JSON.parse(text) as { c?: Choice[] };
    return Array.isArray(parsed.c) ? parsed.c.filter((choice) => typeof choice?.i === "number" && typeof choice?.l === "string").slice(0, 30) : [];
  } catch {
    return [];
  }
}

function ConnectActions({ workspaceId }: { workspaceId: string }) {
  const { connectUrl } = useGitHubConnectionActions(workspaceId);
  const [going, setGoing] = useState<"install" | "existing" | null>(null);
  const go = (which: "install" | "existing") => {
    setGoing(which);
    connectUrl.mutate({ workspaceId }, {
      onSuccess: (result) => window.location.assign(which === "install" ? result.url : result.existingUrl),
      onError: () => setGoing(null),
    });
  };
  const error = githubError(connectUrl.error, "Could not start connecting. Please try again.");
  return <div>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={going !== null} onClick={() => go("install")}>{going === "install" ? "Opening GitHub…" : "Connect GitHub"}</Button>
      <Button variant="ghost" disabled={going !== null} onClick={() => go("existing")}>{going === "existing" ? "Opening GitHub…" : "Use an existing installation"}</Button>
    </div>
    {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
  </div>;
}

function HowLinkingWorks() {
  const rows = [
    { icon: <GitPullRequest size={16} aria-hidden="true" />, title: "Task keys link pull requests, issues and commits", text: "Put a key like COM-42 in a pull request title, branch or description, an issue, or a commit message." },
    { icon: <GitBranch size={16} aria-hidden="true" />, title: "Closing keywords mark the link", text: "“Fixes COM-42”, “closes COM-42” or “resolves COM-42” marks the pull request as the one that closes the task." },
    { icon: <Link2 size={16} aria-hidden="true" />, title: "Decision links link decisions", text: "Paste a decision’s Commons link in a pull request or issue description to link it to that decision." },
  ];
  return <section aria-labelledby="github-how-title" className="mt-10">
    <h2 id="github-how-title" className="type-canopy-label m-0">How linking works</h2>
    <ul className="mt-3 grid gap-3 md:grid-cols-3">
      {rows.map((row) => <li key={row.title} className="rounded-xl border border-border-subtle bg-surface p-4">
        <span className="inline-flex size-8 items-center justify-center rounded-lg bg-surface-active text-brand-link">{row.icon}</span>
        <p className="m-0 mt-3 text-sm font-medium text-text-primary">{row.title}</p>
        <p className="m-0 mt-1 text-[0.8125rem] leading-6 text-text-muted">{row.text}</p>
      </li>)}
    </ul>
    <p className="m-0 mt-3 text-[0.8125rem] leading-6 text-text-muted">Anyone can also paste a GitHub link into a task or a decision with Add link, with or without the app.</p>
  </section>;
}

export function GitHubSettings({ workspaceId }: GitHubSettingsProps) {
  const connection = useGitHubConnection(workspaceId);
  const params = useSearchParams();
  const data = connection.data;
  const connectedId = params.get("connected");
  const failure = failureCopy(params.get("error"), params.get("prefix"));
  const ticket = params.get("choose");
  const choices = ticket ? pickChoices(ticket) : [];
  const justConnected = connectedId ? data?.connections.find((item) => item.id === connectedId) : undefined;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow={<Link href={`/workspace/${workspaceId}/settings`} className="font-sans normal-case tracking-normal text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Settings</Link>}
      title="GitHub"
      meta={<span>Link pull requests, issues and commits to the tasks and decisions they serve.</span>}
      actions={data?.configured && data.canManage ? <ConnectActions workspaceId={workspaceId} /> : null}
    />
    <div className="mt-6 max-w-[56rem]">
      {justConnected ? <p role="status" className="m-0 mb-5 rounded-[10px] border-l-2 border-callout-line bg-callout px-3 py-2 text-sm text-text-primary">
        Connected to {justConnected.accountLogin}: {justConnected.repositories.length === 1 ? "1 repository" : `${justConnected.repositories.length} repositories`}.
      </p> : null}
      {failure ? <p role="alert" className="m-0 mb-5 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">{failure}</p> : null}
      {ticket && data?.canManage ? <section aria-labelledby="github-choose-title" className="mb-6 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
        <h2 id="github-choose-title" className="m-0 text-base font-semibold text-text-primary">Which installation should this workspace use?</h2>
        {choices.length ? <ul className="mt-3 space-y-2">
          {choices.map((choice) => <li key={choice.i}>
            <a href={`/api/github/setup?hop=1&ticket=${encodeURIComponent(ticket)}&pick=${choice.i}`} className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-border-subtle px-3 py-2 text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
              <span className="min-w-0 font-medium text-text-primary wrap-anywhere">{choice.l}</span>
              <span className="shrink-0 text-xs text-text-muted">{choice.t === "Organization" ? "Organization" : "Personal account"}</span>
            </a>
          </li>)}
        </ul> : <p className="m-0 mt-2 text-sm text-text-secondary">{ERROR_COPY.connectionFailed}</p>}
      </section> : null}

      {connection.isLoading ? <LoadingState label="Loading GitHub settings…" /> : null}
      {connection.error && !data ? <ErrorState title="Could not load GitHub settings" description="Please try again in a moment." onRetry={() => void connection.refetch()} retrying={connection.isFetching} /> : null}
      {data && !data.configured ? <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
        <h2 className="m-0 text-base font-semibold text-text-primary">GitHub isn&rsquo;t set up yet</h2>
        <p className="m-0 mt-1.5 max-w-[60ch] text-sm leading-6 text-text-secondary">{EMPTY_COPY.githubNotSetUp}</p>
      </div> : null}
      {data ? <section aria-labelledby="github-connections-title" className={data.configured ? "" : "mt-8"}>
        <h2 id="github-connections-title" className="type-canopy-label m-0">{data.connections.length ? `Connections · ${data.connections.length}` : "Connections"}</h2>
        {data.connections.length ? <div className="mt-3 space-y-4">
          {data.connections.map((item) => <ConnectionCard key={item.id} workspaceId={workspaceId} connection={item} canManage={data.canManage} />)}
        </div> : <p className="m-0 mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">
          {data.configured
            ? data.canManage ? "No GitHub account is connected yet. Connect GitHub to install the Commons app on an account or organization and choose its repositories." : "No GitHub account is connected yet. Only admins and the owner can connect GitHub."
            : "No GitHub account is connected."}
        </p>}
      </section> : null}
      <HowLinkingWorks />
    </div>
  </div>;
=======
export function GitHubSettings({ workspaceId }: GitHubSettingsProps) {
  // H5 row 9: the offer to turn on the pull request rule templates once connected (FR-69).
  return <GitHubTemplatesOffer workspaceId={workspaceId} />;
>>>>>>> a8586c8 (Commons: Automations: rules, builder, templates, run log and safety limits (H5 FR-61 to FR-70))
}
