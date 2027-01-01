"use client";

import Link from "next/link";
import { GitPullRequest } from "lucide-react";
import { useState } from "react";

import { PR_TRIGGERS } from "@repo/validators/automation";
import { Button } from "@/components/ui/Button";
import { GITHUB_TEMPLATE_KEYS } from "@/lib/work/automation-templates";
import { trpc } from "@/lib/trpc/api-client";

// The offer in GitHub settings (work FRD, F15.4, FR-69): once a workspace is
// connected, managers can turn on the two pull request templates ("Move
// tasks to In progress when a pull request opens", "Mark tasks Done when a
// closing pull request merges") in one step. Hidden when GitHub isn't
// connected, for members, and once the workspace has any pull request rule.
export function GitHubTemplatesOffer({ workspaceId }: { workspaceId: string }) {
  const utils = trpc.useUtils();
  const status = trpc.github.status.useQuery({ workspaceId }, { staleTime: 60_000 });
  const connected = Boolean(status.data?.configured && status.data.connections.length && status.data.canManage);
  const rules = trpc.automation.list.useQuery({ workspaceId }, { enabled: connected });
  const templates = trpc.automation.templates.useQuery({ workspaceId }, { enabled: connected, staleTime: 60_000 });
  const create = trpc.automation.create.useMutation();
  const [state, setState] = useState<"offer" | "saving" | "done" | "dismissed">("offer");
  const [error, setError] = useState<string | null>(null);

  if (!connected || !rules.data || !templates.data || state === "dismissed") return null;
  const hasPrRule = rules.data.some((rule) => (PR_TRIGGERS as readonly string[]).includes(rule.trigger));
  if (hasPrRule && state !== "done") return null;

  const turnOn = async () => {
    setState("saving");
    setError(null);
    try {
      for (const template of templates.data.filter((item) => (GITHUB_TEMPLATE_KEYS as readonly string[]).includes(item.key))) {
        await create.mutateAsync({ workspaceId, rule: template.rule, enabled: true });
      }
      void utils.automation.list.invalidate({ workspaceId });
      setState("done");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That didn't work. Try again.");
      setState("offer");
    }
  };

  return <section aria-labelledby="github-templates-heading" className="flex flex-col gap-3 rounded-[14px] border border-callout-line bg-callout p-4 sm:flex-row sm:items-center">
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-text-secondary"><GitPullRequest size={18} /></span>
    <div className="min-w-0 flex-1">
      <h3 id="github-templates-heading" className="m-0 text-sm font-semibold text-text-primary">{state === "done" ? "Pull request rules are on" : "Let pull requests move tasks"}</h3>
      <p className="m-0 mt-1 text-xs leading-5 text-text-secondary">
        {state === "done"
          ? <>Tasks move to In progress when a pull request opens, and to Done when a closing one merges. <Link href={`/workspace/${workspaceId}/automations`} className="font-medium text-brand-link underline-offset-2 hover:underline">See them in Automations</Link>.</>
          : "Turn on two rules: move tasks to In progress when a pull request opens, and mark them Done when a closing pull request merges."}
      </p>
      {error ? <p role="alert" className="m-0 mt-1 text-xs text-danger">{error}</p> : null}
    </div>
    {state !== "done" ? <div className="flex shrink-0 flex-wrap gap-2">
      <Button size="sm" variant="ghost" onClick={() => setState("dismissed")} disabled={state === "saving"}>Not now</Button>
      <Button size="sm" variant="primary" onClick={() => void turnOn()} disabled={state === "saving"}>{state === "saving" ? "Turning on…" : "Turn on both"}</Button>
    </div> : null}
  </section>;
}
