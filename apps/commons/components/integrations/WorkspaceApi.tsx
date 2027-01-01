"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useState } from "react";

import type { CreatedToken } from "@repo/validators/enterprise";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { NewTokenDialog } from "@/components/integrations/NewTokenDialog";
import { TokenList } from "@/components/integrations/TokenList";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { tokenProblem, useWorkspaceApiTokens } from "@/hooks/useApiTokens";
import { useCapabilities } from "@/hooks/useCapabilities";

// Organization → API (H7 FRD, F6.2, FR-33): the workspace's own read-only
// tokens, and members' personal tokens that reach it.
export function WorkspaceApi({ workspaceId }: { workspaceId: string }) {
  const { list, create, revoke } = useWorkspaceApiTokens(workspaceId);
  const { can } = useCapabilities(workspaceId);
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const openDialog = () => { create.reset(); setCreated(null); setOpen(true); };
  // Which list a failed revoke belongs to, so the message shows under it.
  const failedIn = (tokens: readonly { id: string }[]) => Boolean(revoke.error) && tokens.some((token) => token.id === revoke.variables?.tokenId);

  if (list.isLoading) return <LoadingState label="Loading tokens..." />;
  if (!list.data) return <ErrorState title="Could not load the tokens" onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  const { workspaceTokens, personalTokens } = list.data;
  return <div className="space-y-10">
    <section aria-labelledby="workspace-tokens">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <SectionLabel id="workspace-tokens">Workspace tokens</SectionLabel>
          <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">For dashboards and integrations. They can only read what every member can, and never see email addresses. <Link href="/developers" className="font-medium text-brand-link hover:underline">Read the API guide</Link></p>
        </div>
        <Button variant="primary" className="min-h-10" onClick={openDialog} icon={<Plus size={16} aria-hidden="true" />}>New workspace token</Button>
      </div>
      {workspaceTokens.length ? <TokenList
        label="Workspace tokens" tokens={workspaceTokens} warning="Anything using this token stops working at once."
        revoking={revoke.isPending} failed={failedIn(workspaceTokens)}
        onRevoke={(token, done) => revoke.mutate({ workspaceId, tokenId: token.id }, { onSuccess: done })}
      /> : <EmptyState title="No workspace tokens yet." description="Create one to read this workspace from another tool." />}
    </section>
    <section aria-labelledby="member-tokens">
      <SectionLabel id="member-tokens">Members&rsquo; personal tokens</SectionLabel>
      <p className="mb-4 mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">These act as the member who made them. Revoking one here stops it in this workspace only.</p>
      {personalTokens.length ? <TokenList
        label="Members' personal tokens" tokens={personalTokens} warning="It stops working in this workspace at once, and can't be allowed again. Its other workspaces are not affected."
        revoking={revoke.isPending} failed={failedIn(personalTokens)}
        onRevoke={(token, done) => revoke.mutate({ workspaceId, tokenId: token.id }, { onSuccess: done })}
      /> : <EmptyState title="No personal tokens reach this workspace." />}
    </section>
    {open ? <NewTokenDialog
      title="New workspace token" description="It belongs to this workspace, can only read, and keeps working if you leave."
      scopes={[{ scope: "read" as const }, { scope: "audit:read" as const, ...(can("VIEW_AUDIT_LOG") ? {} : { unavailable: "You need access to the audit log to give this." }) }]}
      pending={create.isPending} error={tokenProblem(create.error)} created={created}
      onCreate={({ name, scopes, expiresInDays }) => create.mutate({ workspaceId, name, scopes, expiresInDays }, { onSuccess: setCreated })} onClose={() => setOpen(false)}
    /> : null}
  </div>;
}
