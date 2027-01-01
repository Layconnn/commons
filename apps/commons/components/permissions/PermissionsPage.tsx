"use client";

import { Plus, UserRound, UsersRound, X } from "lucide-react";
import { useRef, useState } from "react";

import type { CapabilityGrantView, CapabilityKey, CapabilityRole, CapabilityRow } from "@repo/validators/enterprise";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { useCapabilities } from "@/hooks/useCapabilities";
import { LOWEST_LABELS } from "@/lib/enterprise/capabilities";
import { ExplainPanel } from "./ExplainPanel";
import { GrantDialog } from "./GrantDialog";
import { permissionError, usePermissionActions, usePermissionsMatrix } from "./usePermissions";

const SAVED = "Permissions updated. Changes apply now.";
const ROLE_WORDS: Record<CapabilityRole, string> = { ...LOWEST_LABELS, MEMBER: "Members and above", ADMIN: "Admins and the owner" };

const targetName = (grant: CapabilityGrantView) => (grant.target.kind === "team" ? `@${grant.target.handle}` : grant.target.label);
const grantNote = (grant: CapabilityGrantView) => [
  grant.scope === "TEAM_OWN" ? "own decisions" : null,
  // FR-9: an archived team's grants wait until it is restored.
  grant.target.kind === "team" && grant.target.archived ? "archived, not applied" : null,
].filter(Boolean).join(" · ");

function GrantChip({ row, grant, onRemove, removing }: { row: CapabilityRow; grant: CapabilityGrantView; onRemove?: () => void; removing: boolean }) {
  const Icon = grant.target.kind === "team" ? UsersRound : UserRound;
  const note = grantNote(grant);
  return <li className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-sm border border-border bg-surface-subtle pl-2 text-xs text-text-primary ${onRemove ? "pr-0.5" : "pr-2"} ${removing ? "opacity-60" : ""}`}>
    <Icon size={13} aria-hidden="true" className="shrink-0 text-text-muted" />
    <span className="min-w-0 wrap-anywhere">{targetName(grant)}{note ? <span className="text-text-muted"> · {note}</span> : null}</span>
    {onRemove ? <button type="button" disabled={removing} onClick={onRemove} aria-label={`Remove “${row.label}” from ${targetName(grant)}${grant.scope === "TEAM_OWN" ? " (own decisions)" : ""}`}
      className="grid size-7 shrink-0 place-items-center rounded-sm text-text-muted pointer-coarse:size-11 hover:bg-surface-hover hover:text-text-primary disabled:opacity-50"><X size={13} aria-hidden="true" /></button> : null}
  </li>;
}

// Permissions (H7 FRD, F3; FR-15, FR-16): one row per capability with its
// lowest role and its grants. The owner changes them, everyone else reads
// them. The table becomes stacked rows where space is narrow; explicit roles keep its
// semantics there. Live: permissions.changed.
export function PermissionsPage({ workspaceId }: { workspaceId: string }) {
  const matrix = usePermissionsMatrix(workspaceId);
  const { role } = useCapabilities(workspaceId);
  const { setLowestRole, removeGrant } = usePermissionActions(workspaceId);
  const [granting, setGranting] = useState<CapabilityKey | null>(null);
  const [saved, setSaved] = useState(false);
  const addButtons = useRef(new Map<CapabilityKey, HTMLButtonElement>());

  if (!matrix.data) {
    return matrix.error
      ? <ErrorState title="Could not load permissions" description="Please try again in a moment." onRetry={() => void matrix.refetch()} retrying={matrix.isFetching} />
      : <LoadingState label="Loading Permissions…" />;
  }
  const { canEdit, rows, teams, grantCount, grantLimit } = matrix.data;
  const full = grantCount >= grantLimit;
  const dialogRow = canEdit ? rows.find((row) => row.capability === granting) : undefined;
  const problem = permissionError(setLowestRole.error ?? removeGrant.error);
  const starting = () => { setSaved(false); setLowestRole.reset(); removeGrant.reset(); };

  const change = (capability: CapabilityKey, lowestRole: CapabilityRole) => {
    starting();
    setLowestRole.mutate({ workspaceId, capability, lowestRole }, { onSuccess: () => setSaved(true) });
  };
  const remove = (row: CapabilityRow, grantId: string) => {
    starting();
    removeGrant.mutate({ grantId }, { onSuccess: () => {
      setSaved(true);
      // The chip goes; keep the keyboard in its row.
      addButtons.current.get(row.capability)?.focus();
    } });
  };

  // Widths follow the space beside the rail, not the window.
  return <><div className="@container min-w-0"><div className="flex min-w-0 flex-col gap-8 @5xl:flex-row @5xl:items-start">
    <section aria-labelledby="capabilities-title" className="@container min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <SectionLabel id="capabilities-title">Who can do what</SectionLabel>
        <p className="m-0 text-xs text-text-muted">{grantCount} of {grantLimit} grants</p>
      </div>
      <p className="m-0 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">
        {canEdit ? "Choose the lowest role for each permission, then grant it to teams or people beyond their role. You always hold every permission as the owner; guests hold none."
          : "Only the workspace owner can change permissions. The owner always holds every permission; guests hold none."}
      </p>
      <div aria-live="polite" className="empty:hidden">
        {saved && !problem ? <p role="status" className="m-0 mt-3 rounded-sm border-l-2 border-success bg-callout px-3 py-2 text-sm text-text-primary">{SAVED}</p> : null}
      </div>
      {problem ? <p role="alert" className="m-0 mt-3 rounded-sm border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{problem}</p> : null}

      <div className="mt-4 overflow-hidden rounded-sm border border-border bg-surface">
        <table role="table" className="w-full border-collapse text-sm @max-2xl:block">
          <caption className="sr-only">Permissions, the lowest role that holds each one, and the teams and people it is granted to</caption>
          <thead role="rowgroup" className="@max-2xl:sr-only">
            <tr role="row" className="bg-surface-subtle">
              <th role="columnheader" scope="col" className="w-[36%] px-4 py-2.5 text-left text-xs font-semibold text-text-secondary">Permission</th>
              <th role="columnheader" scope="col" className="w-[16rem] px-4 py-2.5 text-left text-xs font-semibold text-text-secondary">Lowest role</th>
              <th role="columnheader" scope="col" className="px-4 py-2.5 text-left text-xs font-semibold text-text-secondary">Also granted to</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="@max-2xl:block">
            {rows.map((row) => {
              // The choice shows at once and settles to the saved value.
              const saving = setLowestRole.isPending && setLowestRole.variables?.capability === row.capability;
              const value = saving ? setLowestRole.variables!.lowestRole : row.lowestRole;
              return <tr key={row.capability} role="row" className="border-t border-border @max-2xl:block @max-2xl:px-4 @max-2xl:py-4 @max-2xl:first:border-t-0">
                <th role="rowheader" scope="row" className="px-4 py-3.5 text-left align-top font-normal @max-2xl:block @max-2xl:p-0">
                  <span className="block font-semibold text-text-primary">{row.label}</span>
                  <span className="mt-0.5 block max-w-[46ch] text-xs leading-5 text-text-muted">{row.description}</span>
                </th>
                <td role="cell" className="px-4 py-3 align-top @max-2xl:mt-3 @max-2xl:block @max-2xl:p-0">
                  {canEdit ? <>
                    <select aria-label={`Lowest role for “${row.label}”`} value={value} disabled={setLowestRole.isPending}
                      onChange={(event) => change(row.capability, event.target.value as CapabilityRole)}
                      className="min-h-9 w-full pointer-coarse:min-h-11 min-w-0 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary disabled:opacity-60">
                      {row.allowedLowest.map((choice) => <option key={choice} value={choice}>{ROLE_WORDS[choice]}</option>)}
                    </select>
                    {value !== row.defaultLowest ? <span className="mt-1 block text-xs text-text-muted">Default: {ROLE_WORDS[row.defaultLowest]}</span> : null}
                  </> : <span className="inline-block py-0.5 text-text-secondary">{ROLE_WORDS[row.lowestRole]}</span>}
                </td>
                <td role="cell" className="px-4 py-3 align-top @max-2xl:mt-3 @max-2xl:block @max-2xl:p-0">
                  {row.grantable === "none" ? <span className="inline-block py-1 text-xs text-text-muted">By role only</span> : <div className="flex flex-wrap items-center gap-1.5">
                    {row.grants.length ? <ul aria-label={`Granted “${row.label}”`} className="m-0 flex min-w-0 list-none flex-wrap gap-1.5 p-0">
                      {row.grants.map((grant) => <GrantChip key={grant.id} row={row} grant={grant}
                        removing={removeGrant.isPending && removeGrant.variables?.grantId === grant.id}
                        onRemove={canEdit ? () => remove(row, grant.id) : undefined} />)}
                    </ul> : canEdit ? null : <span className="py-1 text-xs text-text-muted">Nobody</span>}
                    {canEdit ? <Button ref={(node) => { if (node) addButtons.current.set(row.capability, node); else addButtons.current.delete(row.capability); }}
                      size="sm" variant="ghost" icon={<Plus size={13} aria-hidden="true" />} disabled={full}
                      aria-label={`Add grant for “${row.label}”`} onClick={() => { starting(); setGranting(row.capability); }}>Add grant</Button> : null}
                  </div>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      {canEdit && full ? <p className="m-0 mt-3 text-sm text-text-muted">This workspace has all {grantLimit} grants it can hold. Remove one to add another.</p> : null}
    </section>

    <div className="min-w-0 @5xl:sticky @5xl:top-24 @5xl:w-[21rem] @5xl:shrink-0">
      <ExplainPanel workspaceId={workspaceId} manager={role === "OWNER" || role === "ADMIN"} />
    </div>

  </div></div>
    {dialogRow ? <GrantDialog workspaceId={workspaceId} row={dialogRow} teams={teams} onClose={() => setGranting(null)} onGranted={() => setSaved(true)} /> : null}
  </>;
}
