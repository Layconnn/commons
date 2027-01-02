"use client";

import Link from "next/link";
import { useState } from "react";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button, ButtonLink } from "@/components/ui/Button";
import { SectionLabel, StatusPill } from "@/components/ui/Canopy";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { RequireTwoStepDialog } from "./RequireTwoStepDialog";
import { twoStepRuleError, useSetTwoStepRule, useTwoStepRule } from "./useTwoStepRule";

// Organization, Two-step (H7 FRD, F9b, FR-81): the owner asks everyone in the
// workspace for two-step sign-in. Live: twostep.changed.

const link = "text-brand-link underline underline-offset-2 hover:decoration-2";

export function TwoStepRulePage({ workspaceId }: { workspaceId: string }) {
  const rule = useTwoStepRule(workspaceId);
  const workspace = useWorkspaceDetail(workspaceId);
  const set = useSetTwoStepRule(workspaceId);
  const [asking, setAsking] = useState<"on" | "off" | null>(null);
  if (!rule.data) {
    return rule.error
      ? <ErrorState title="Could not load the two-step rule" description="Please try again in a moment." onRetry={() => void rule.refetch()} retrying={rule.isFetching} />
      : <LoadingState label="Loading the two-step rule…" />;
  }
  const { required, ownTwoStep, people, without, ssoEnabled } = rule.data;
  const name = workspace.data?.name ?? "this workspace";
  const ask = (next: "on" | "off") => { set.reset(); setAsking(next); };
  const save = (next: boolean) => set.mutate({ workspaceId, required: next }, { onSuccess: () => setAsking(null) });
  const error = twoStepRuleError(set.error);

  return <div className="@container min-w-0">
    <div className="grid min-w-0 gap-10 @4xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
      <section aria-labelledby="two-step-rule" className="min-w-0">
        <div className="rounded-sm border border-border bg-surface px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 id="two-step-rule" className="m-0 text-base font-semibold text-text-primary">Require two-step sign-in</h2>
            <span role="status"><StatusPill tone={required ? "decided" : "neutral"}>{required ? "Required" : "Not required"}</StatusPill></span>
          </div>
          <p className="m-0 mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">{required
            ? <>Nobody opens {name} without two-step sign-in on their own account.</>
            : <>People without two-step sign-in won’t be able to open {name} until they turn it on. Nobody is signed out.</>}</p>
          <p className="m-0 mt-4 border-t border-border-subtle pt-4 text-sm text-text-primary">
            {without === 0 ? "Everyone here has two-step sign-in."
              : <><strong className="font-semibold">{without} of {people}</strong> {people === 1 ? "person doesn’t" : "people don’t"} have two-step sign-in yet.{required ? <> <Link href={`/workspace/${workspaceId}/members`} className={link}>See who in Members</Link></> : null}</>}
          </p>
          {!required && !ownTwoStep ? <div className="mt-4 border-l-2 border-callout-line bg-callout px-4 py-3">
            <p id="two-step-own" className="m-0 text-sm text-text-primary">Turn on two-step sign-in for your own account first, so the rule can’t lock you out.</p>
            <ButtonLink href="/settings/security/two-step" size="sm" className="mt-3">Set up your two-step</ButtonLink>
          </div> : null}
          <div className="mt-5">
            {required ? <Button onClick={() => ask("off")}>Stop requiring two-step</Button>
              : <Button variant="primary" disabled={!ownTwoStep} aria-describedby={ownTwoStep ? undefined : "two-step-own"} onClick={() => ask("on")}>Require two-step…</Button>}
          </div>
        </div>
      </section>
      <section aria-labelledby="two-step-who" className="min-w-0">
        <SectionLabel id="two-step-who">Who it applies to</SectionLabel>
        <dl className="m-0 mt-3 divide-y divide-border-subtle border-y border-border-subtle text-sm leading-6">
          {[
            ["Everyone here", "Admins, members and guests, whatever they can open."],
            ["Google and GitHub", "They need two-step in Commons too. Google and GitHub don’t tell Commons whether they asked for a code."],
            ["Single sign-on", "Anyone who signed in with this workspace’s own SSO doesn’t need it. Your identity provider handles it."],
            ["API tokens", "Personal tokens stop working here for anyone without two-step. Workspace tokens, SCIM and webhooks keep working."],
          ].map(([term, text]) => <div key={term} className="py-3">
            <dt className="font-semibold text-text-primary">{term}</dt>
            <dd className="m-0 mt-0.5 text-text-secondary">{text}</dd>
          </div>)}
        </dl>
      </section>
    </div>
    {asking === "on" ? <RequireTwoStepDialog workspaceName={name} without={without} ssoEnabled={ssoEnabled} busy={set.isPending} error={error} onClose={() => setAsking(null)} onConfirm={() => save(true)} /> : null}
    {asking === "off" ? <ConfirmDialog title="Stop requiring two-step?" confirm="Stop requiring" working="Saving…" danger busy={set.isPending} error={error} onClose={() => setAsking(null)} onConfirm={() => save(false)}>
      <p className="m-0">People without two-step sign-in can open {name} again straight away. Everyone who has it keeps it.</p>
    </ConfirmDialog> : null}
  </div>;
}
