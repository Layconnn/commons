"use client";

import { Plus, UserCog, UserRound, UsersRound, X } from "lucide-react";
import { useRef, useState } from "react";

import type { CapabilityGrantView, CapabilityKey, CapabilityRole, CapabilityRow } from "@repo/validators/enterprise";

import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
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

const grantedTo = (row: CapabilityRow) => row.grantable === "none" ? "By role only" : row.grants.map(targetName).join(", ") || "Nobody";

// Permissions (H7 FRD, F3; FR-15, FR-16): one row per capability with its
// lowest role, and one per grant. The owner changes them from each row's menu,
// everyone else reads them. Live: permissions.changed.
export function PermissionsPage({ workspaceId }: { workspaceId: string }) {
  const matrix = usePermissionsMatrix(workspaceId);
  const { role } = useCapabilities(workspaceId);
  const { setLowestRole, removeGrant } = usePermissionActions(workspaceId);
  const [dialog, setDialog] = useState<{ kind: "role" | "grant"; capability: CapabilityKey } | { kind: "remove"; grantId: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const grantsTitle = useRef<HTMLHeadingElement>(null);

  if (!matrix.data) {
    return matrix.error
      ? <ErrorState title="Could not load permissions" description="Please try again in a moment." onRetry={() => void matrix.refetch()} retrying={matrix.isFetching} />
      : <LoadingState label="Loading Permissions…" />;
  }
  const { canEdit, rows, teams, grantCount, grantLimit } = matrix.data;
  const full = grantCount >= grantLimit;
  const close = () => setDialog(null);
  const open = (next: NonNullable<typeof dialog>) => { setSaved(false); setLowestRole.reset(); removeGrant.reset(); setDialog(next); };
  const grants = rows.flatMap((row) => row.grants.map((grant) => ({ row, grant })));
  // The dialogs follow the live list.
  const dialogRow = canEdit && dialog && dialog.kind !== "remove" ? rows.find((row) => row.capability === dialog.capability) : undefined;
  const removing = canEdit && dialog?.kind === "remove" ? grants.find(({ grant }) => grant.id === dialog.grantId) : undefined;
  const grantName = ({ row, grant }: (typeof grants)[number]) => `“${row.label}” for ${targetName(grant)}${grant.scope === "TEAM_OWN" ? " (own decisions)" : ""}`;

  // Widths follow the space beside the rail, not the window.
  return <><div className="@container min-w-0"><div className="flex min-w-0 flex-col gap-8 @5xl:flex-row @5xl:items-start">
    <section aria-labelledby="capabilities-title" className="@container min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="capabilities-title" className="type-card-title m-0">Who can do what</h2>
        <p className="m-0 text-xs text-text-muted">{grantCount} of {grantLimit} grants</p>
      </div>
      <p className="m-0 mt-1.5 max-w-[70ch] text-sm leading-6 text-text-muted">
        {canEdit ? "Choose the lowest role for each permission, then grant it to teams or people beyond their role. You always hold every permission as the owner; guests hold none."
          : "Only the workspace owner can change permissions. The owner always holds every permission; guests hold none."}
      </p>
      <div aria-live="polite" className="empty:hidden">
        {saved ? <p role="status" className="m-0 mt-3 border-l-[3px] border-success bg-callout px-3 py-2 text-sm text-text-primary">{SAVED}</p> : null}
      </div>

      <div className="mt-4"><DataTable
        label="Permissions"
        rows={rows}
        rowKey={(row) => row.capability}
        rowName={(row) => `“${row.label}”`}
        columns={[
          { key: "permission", header: "Permission", cell: (row) => <RowTitle>{row.label}</RowTitle> },
          { key: "about", header: "What it allows", from: "details", cell: (row) => row.description },
          { key: "lowest", header: "Lowest role", width: "w-44", from: "sm", cell: (row) => ROLE_WORDS[row.lowestRole] },
          { key: "default", header: "Default", from: "details", cell: (row) => ROLE_WORDS[row.defaultLowest] },
          { key: "granted", header: "Also granted to", width: "w-44", from: "lg", cell: grantedTo },
        ]}
        details={canEdit || "button"}
        button={(row) => canEdit ? { key: "role", label: "Change role", icon: UserCog, onSelect: () => open({ kind: "role", capability: row.capability }) } : null}
        actions={(row) => canEdit && row.grantable !== "none" ? [{ key: "grant", label: "Add grant", icon: Plus, disabled: full, onSelect: () => open({ kind: "grant", capability: row.capability }) }] : []}
      /></div>
      {canEdit && full ? <p className="m-0 mt-3 text-sm text-text-muted">This workspace has all {grantLimit} grants it can hold. Remove one to add another.</p> : null}

      <h2 ref={grantsTitle} tabIndex={-1} id="grants-title" className="type-card-title m-0 mt-9 rounded-sm">Grants</h2>
      {grants.length ? <div className="mt-3"><DataTable
        label="Grants"
        rows={grants}
        rowKey={({ grant }) => grant.id}
        rowName={grantName}
        columns={[
          { key: "who", header: "Granted to", cell: ({ grant }) => <RowTitle icon={grant.target.kind === "team" ? <UsersRound size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}>{targetName(grant)}</RowTitle> },
          { key: "permission", header: "Permission", width: "w-44", from: "sm", cell: ({ row }) => row.label },
          { key: "note", header: "Applies to", width: "w-52", from: "lg", cell: ({ grant }) => grantNote(grant) || "Everything" },
        ]}
        details={canEdit || "button"}
        button={({ grant }) => canEdit ? { key: "remove", label: "Remove grant", icon: X, danger: true, onSelect: () => open({ kind: "remove", grantId: grant.id }) } : null}
      /></div> : <p className="m-0 mt-3 border-y border-border py-5 text-sm text-text-secondary">No grants. {canEdit ? "Choose Add grant in a permission’s menu to give it to a team or a person." : "Everyone’s permissions come from their role."}</p>}
    </section>

    <div className="min-w-0 @5xl:sticky @5xl:top-24 @5xl:w-[21rem] @5xl:shrink-0">
      <ExplainPanel workspaceId={workspaceId} manager={role === "OWNER" || role === "ADMIN"} />
    </div>

  </div></div>
    {dialogRow && dialog?.kind === "grant" ? <GrantDialog workspaceId={workspaceId} row={dialogRow} teams={teams} onClose={close} onGranted={() => setSaved(true)} /> : null}
    {dialogRow && dialog?.kind === "role" ? <LowestRoleDialog key={dialogRow.capability} row={dialogRow} busy={setLowestRole.isPending} error={permissionError(setLowestRole.error)} onClose={close}
      onSave={(lowestRole) => setLowestRole.mutate({ workspaceId, capability: dialogRow.capability, lowestRole }, { onSuccess: () => { setSaved(true); close(); } })} /> : null}
    {removing ? <ActionModal title={`Remove ${grantName(removing)}?`} description="They keep only what their role and other grants allow. This applies at once." confirmLabel="Remove grant" busyLabel="Removing…" danger
      busy={removeGrant.isPending} error={permissionError(removeGrant.error)} onClose={close}
      onConfirm={() => removeGrant.mutate({ grantId: removing.grant.id }, { onSuccess: () => {
        setSaved(true);
        close();
        // The row goes with its buttons; keep the keyboard in this section.
        requestAnimationFrame(() => grantsTitle.current?.focus());
      } })} /> : null}
  </>;
}

function LowestRoleDialog({ row, busy, error, onSave, onClose }: { row: CapabilityRow; busy: boolean; error: string | null; onSave: (role: CapabilityRole) => void; onClose: () => void }) {
  const [role, setRole] = useState(row.lowestRole);
  return <ActionModal title={`Lowest role for “${row.label}”`} description={row.description} confirmLabel="Change role" busy={busy} disabled={role === row.lowestRole} error={error} onClose={onClose} onConfirm={() => onSave(role)}>
    <label className="block text-sm font-semibold text-text-primary">Lowest role
      <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as CapabilityRole)}
        className="mt-1.5 min-h-10 w-full rounded-sm border border-control-border bg-surface px-3 text-sm font-normal text-text-primary pointer-coarse:min-h-11 disabled:opacity-60">
        {row.allowedLowest.map((choice) => <option key={choice} value={choice}>{ROLE_WORDS[choice]}</option>)}
      </select>
    </label>
    <p className="m-0 mt-2 text-xs text-text-muted">Default: {ROLE_WORDS[row.defaultLowest]}</p>
  </ActionModal>;
}
