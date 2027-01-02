"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useState } from "react";

import type { CreatedToken } from "@repo/validators/enterprise";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { NewTokenDialog } from "@/components/integrations/NewTokenDialog";
import { TokenList } from "@/components/integrations/TokenList";
import { SettingsHeader } from "@/components/settings/SettingsFrame";
import { Button } from "@/components/ui/Button";
import { tokenProblem, useMyApiTokens } from "@/hooks/useApiTokens";
import { useWorkspaceSwitcherList } from "@/hooks/useWorkspace";

const SCOPES = [{ scope: "read" }, { scope: "discussions:write" }, { scope: "decisions:write" }] as const;

// Personal API tokens in Settings (H7 FRD, F6.1, FR-32).
export function ApiTokens() {
  const { list, create, revoke } = useMyApiTokens();
  const workspaces = useWorkspaceSwitcherList();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  // Guests can't use the API (FR-32 needs USE_API).
  const choices = (workspaces.data?.pages ?? []).flatMap((page) => page.items).filter((item) => !item.guest).map((item) => ({ id: item.workspaceId, name: item.name }));
  const openDialog = () => { create.reset(); setCreated(null); setOpen(true); };

  return <div className="min-w-0">
    <SettingsHeader title="API tokens" intro="Tokens let scripts and tools use Commons as you. What they write shows as yours, marked “via API”." />
    <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
      <Button variant="primary" className="min-h-10" disabled={workspaces.isLoading} onClick={openDialog} icon={<Plus size={16} aria-hidden="true" />}>New token</Button>
      <Link href="/developers" className="text-sm font-medium text-brand-link hover:underline">Read the API guide</Link>
    </div>
    <div className="mt-6">
      {list.isLoading ? <LoadingState label="Loading your tokens..." /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load your tokens" onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data?.length === 0 ? <EmptyState title="No tokens yet." description="Tokens let scripts and tools use Commons as you." /> : null}
      {list.data?.length ? <TokenList
        label="Your API tokens" tokens={list.data} showPlaces
        warning="Anything using this token stops working at once."
        revoking={revoke.isPending} error={revoke.error ? "Could not revoke that token. Try again." : null} onAsk={revoke.reset}
        onRevoke={(token, done) => revoke.mutate({ tokenId: token.id }, { onSuccess: done })}
      /> : null}
    </div>
    {open ? <NewTokenDialog
      title="New token" description="It acts as you, in the workspaces you choose, until it expires or you revoke it."
      scopes={SCOPES} workspaces={choices}
      moreWorkspaces={workspaces.hasNextPage ? { load: () => void workspaces.fetchNextPage(), loading: workspaces.isFetchingNextPage } : undefined}
      pending={create.isPending} error={tokenProblem(create.error)} created={created}
      onCreate={(token) => create.mutate(token, { onSuccess: setCreated })} onClose={() => setOpen(false)}
    /> : null}
  </div>;
}
