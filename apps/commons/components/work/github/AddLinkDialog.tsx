"use client";

import { useId, useState, type FormEvent } from "react";

import { GITHUB_ITEM_URL_PATTERN } from "@repo/validators/github";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { githubError, useGitHubLinkActions, type GitHubTarget } from "@/hooks/useGitHub";

// Add link (work FRD, F13.4, FR-53): paste a pull request, issue or commit
// URL. Works with or without the App; with it, the title and state are read.

const FIELD = "w-full min-h-10 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";

export function AddLinkDialog({ workspaceId, target, configured, onClose }: { workspaceId: string; target: GitHubTarget; configured: boolean; onClose: () => void }) {
  const ids = { url: useId(), hint: useId(), problem: useId() };
  const { add } = useGitHubLinkActions(workspaceId);
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (add.isPending) return;
    const value = url.trim();
    if (!GITHUB_ITEM_URL_PATTERN.test(value)) {
      setProblem("Paste a GitHub pull request, issue or commit link.");
      return;
    }
    setProblem(null);
    add.mutate({ workspaceId, ...target, url: value }, { onSuccess: onClose });
  };

  const shown = problem ?? githubError(add.error, "Could not add the link. Please try again.");
  return <Modal title="Add a GitHub link" description={configured ? "Commons reads its title and state when the GitHub app can see the repository." : "It shows the repository and number until GitHub is set up on this server."} onClose={onClose} busy={add.isPending}>
    <form onSubmit={submit} noValidate className="space-y-4">
      <div>
        <label htmlFor={ids.url} className="text-sm font-semibold text-text-primary">Pull request, issue or commit link</label>
        <input id={ids.url} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} maxLength={500}
          onChange={(event) => { setUrl(event.target.value); setProblem(null); add.reset(); }}
          placeholder="https://github.com/owner/repo/pull/42" aria-describedby={`${ids.hint}${shown ? ` ${ids.problem}` : ""}`} aria-invalid={shown ? true : undefined}
          className={`mt-2 ${FIELD}`} />
        <p id={ids.hint} className="m-0 mt-1.5 text-xs leading-5 text-text-muted">For example …/pull/42, …/issues/7 or …/commit/1a2b3c4.</p>
      </div>
      {shown ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger wrap-anywhere">{shown}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={add.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={add.isPending}>{add.isPending ? "Adding…" : "Add link"}</Button>
      </div>
    </form>
  </Modal>;
}
